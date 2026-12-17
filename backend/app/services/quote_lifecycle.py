"""Ciclo de vida del presupuesto: alta, versiones, emisión inmutable, aprobación y estados comerciales."""
from __future__ import annotations

import hashlib
import json
import uuid
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

from sqlalchemy import select, text, update

from app.core.audit import audit
from app.core.deps import Ctx
from app.core.errors import Conflict, NotFound, Unprocessable
from app.domain.enums import QUOTE_STATUS_LABELS, QUOTE_TRANSITIONS
from app.models import (
    Client,
    ClientContact,
    Company,
    MaterialAssignment,
    Project,
    QuoteChapter,
    QuoteDocument,
    QuoteHeader,
    QuoteItem,
    QuoteStatusHistory,
    QuoteTemplate,
    QuoteVersion,
    User,
)
from app.services import quote_edit as edit
from app.services.pdf import render_offer_pdf
from app.services.pricing import load_rules
from app.services.quote_state import (
    compute,
    load_state,
    persist_calculation,
    serialize_state,
)
from app.services.settings import load_settings


def next_quote_number(ctx: Ctx) -> str:
    year = date.today().year
    number = ctx.db.execute(text("""
        INSERT INTO quote_sequences (company_id, year, last_number) VALUES (:c, :y, 1)
        ON CONFLICT (company_id, year) DO UPDATE SET last_number = quote_sequences.last_number + 1
        RETURNING last_number
    """), {"c": ctx.company_id, "y": year}).scalar_one()
    prefix = load_settings(ctx.db.get(Company, ctx.company_id).settings).quote_prefix
    return f"{prefix}-{year}-{number:04d}"


def record_status(ctx: Ctx, quote: QuoteHeader, to_status: str, note: str | None = None,
                  version_id: uuid.UUID | None = None, from_status: str | None = None) -> None:
    ctx.db.add(QuoteStatusHistory(
        company_id=ctx.company_id, quote_id=quote.id, from_status=from_status, to_status=to_status,
        version_id=version_id, note=(note or None), changed_by=ctx.user.id,
    ))


def recalc(ctx: Ctx, version_id: uuid.UUID) -> None:
    ctx.db.flush()
    ctx.db.expire_all()
    state = load_state(ctx, version_id)
    result, notices = compute(state)
    persist_calculation(ctx, state, result, notices)


def new_version_row(ctx: Ctx, quote: QuoteHeader, number: int, **overrides) -> QuoteVersion:
    """Versión en borrador con los parámetros por defecto de la empresa."""
    cfg = load_settings(ctx.db.get(Company, ctx.company_id).settings)
    client = ctx.db.get(Client, quote.client_id)
    values = dict(
        company_id=ctx.company_id, quote_id=quote.id, version_number=number, status="draft", mode="custom",
        offer_format="global", price_date=date.today(), tax_mode=cfg.default_tax_mode,
        tax_rate=cfg.default_tax_rate, tax_validated=False, target_margin_pct=cfg.target_margin_pct,
        min_margin_pct=cfg.min_margin_pct, max_discount_pct=cfg.max_discount_pct,
        indirect_cost_pct=cfg.indirect_cost_pct, validity_days=cfg.validity_days,
        payment_terms=(client.payment_terms if client and client.payment_terms else cfg.payment_terms) or None,
        execution_time=cfg.execution_time or None, conditions=cfg.conditions or None,
        exclusions=cfg.exclusions or None, discount_pct=Decimal("0"), discount_amount=Decimal("0"),
    )
    values.update({k: v for k, v in overrides.items() if v is not None})
    version = QuoteVersion(**values)
    ctx.db.add(version)
    ctx.db.flush()
    return version


def create_quote(ctx: Ctx, data: dict) -> QuoteVersion:
    db = ctx.db
    client = db.get(Client, data["client_id"])
    if client is None or client.company_id != ctx.company_id:
        raise NotFound("Cliente no encontrado")
    project = None
    if data.get("project_id"):
        project = db.get(Project, data["project_id"])
        if project is None or project.company_id != ctx.company_id:
            raise NotFound("Obra no encontrada")
        if project.client_id != client.id:
            raise Unprocessable("La obra pertenece a otro cliente")
    quote = QuoteHeader(
        company_id=ctx.company_id, number=next_quote_number(ctx), title=data["title"], client_id=client.id,
        project_id=project.id if project else None, owner_id=ctx.user.id, status="draft",
    )
    db.add(quote)
    db.flush()
    floors = None
    if project and (project.floors_above is not None or project.floors_below is not None):
        floors = (project.floors_above or 0) + (project.floors_below or 0)
    version = new_version_row(
        ctx, quote, 1, mode=data.get("mode") or "custom", offer_format=data.get("offer_format") or "global",
        surface_m2=data.get("surface_m2") if data.get("surface_m2") is not None else (project.surface_m2 if project else None),
        floors=data.get("floors") if data.get("floors") is not None else floors,
        difficulty=data.get("difficulty") or (project.difficulty if project else None),
        province=data.get("province") or (project.province if project else None) or client.province,
    )
    quote.current_version_id = version.id
    record_status(ctx, quote, "draft", "Presupuesto creado", version.id)

    if data.get("materials"):
        edit.set_assignments(ctx, version, None, data["materials"])
    pctx = edit.pricing_context(ctx, version)
    rules = load_rules(db)
    if data.get("template_id"):
        apply_template(ctx, version, data["template_id"], pctx, rules)
    if data.get("base_catalog_item_id"):
        chapter = edit.ensure_chapter(ctx, version, None, "Estructura")
        qty = data.get("base_quantity")
        if qty is None:
            qty = version.surface_m2 or Decimal("0")
        edit.add_item(ctx, version, {"chapter_id": chapter.id, "catalog_item_id": data["base_catalog_item_id"],
                                     "quantity": qty}, pctx, rules)
    chapters_by_name: dict[str, QuoteChapter] = {}
    for line in data.get("items") or []:
        name = (line.get("chapter_name") or "").strip() or ("Partidas adicionales" if data.get("base_catalog_item_id") else "Estructura")
        chapter = chapters_by_name.get(name)
        if chapter is None:
            existing = db.execute(select(QuoteChapter).where(
                QuoteChapter.version_id == version.id, QuoteChapter.name == name)).scalar_one_or_none()
            chapter = existing or edit.add_chapter(ctx, version, name)
            chapters_by_name[name] = chapter
        edit.add_item(ctx, version, {**line, "chapter_id": chapter.id}, pctx, rules)
    edit.ensure_chapter(ctx, version, None, "Estructura")
    if project and project.status == "prospect":
        project.status = "quoting"
    recalc(ctx, version.id)
    audit(ctx, "create", "quote", quote.id, f"{quote.number} · {quote.title}")
    return version


# ------------------------------------------------------------------ clonado / versiones
def clone_version_content(ctx: Ctx, source: QuoteVersion, target: QuoteVersion) -> None:
    db = ctx.db
    chapter_map: dict[uuid.UUID, uuid.UUID] = {}
    for ch in db.execute(select(QuoteChapter).where(QuoteChapter.version_id == source.id)
                         .order_by(QuoteChapter.position)).scalars():
        new = QuoteChapter(company_id=ctx.company_id, version_id=target.id, position=ch.position, code=ch.code, name=ch.name)
        db.add(new)
        db.flush()
        chapter_map[ch.id] = new.id
    skip = {"id", "created_at", "updated_at", "version_id", "chapter_id"}
    for item in db.execute(select(QuoteItem).where(QuoteItem.version_id == source.id)).scalars():
        values = {c.key: getattr(item, c.key) for c in QuoteItem.__table__.columns if c.key not in skip}
        values["covers_codes"] = list(item.covers_codes or [])
        clone = QuoteItem(**values, version_id=target.id, chapter_id=chapter_map[item.chapter_id])
        db.add(clone)
        db.flush()
        edit.clone_children(ctx, item.id, clone)
    for a in db.execute(select(MaterialAssignment).where(
            MaterialAssignment.version_id == source.id, MaterialAssignment.item_id.is_(None))).scalars():
        db.add(MaterialAssignment(company_id=ctx.company_id, version_id=target.id, item_id=None, target=a.target,
                                  responsible=a.responsible, note=a.note))
    db.flush()


COPY_VERSION_FIELDS = (
    "mode", "offer_format", "surface_m2", "floors", "difficulty", "province", "discount_pct", "discount_amount",
    "discount_note", "tax_mode", "tax_rate", "target_margin_pct", "min_margin_pct", "max_discount_pct",
    "indirect_cost_pct", "validity_days", "payment_terms", "execution_time", "conditions", "exclusions",
    "notes_internal",
)


def create_new_version(ctx: Ctx, quote_id: uuid.UUID) -> QuoteVersion:
    """Nueva versión en borrador a partir de la última. La versión emitida permanece intacta."""
    db = ctx.db
    quote = db.execute(select(QuoteHeader).where(QuoteHeader.id == quote_id).with_for_update()).scalar_one_or_none()
    if quote is None:
        raise NotFound("Presupuesto no encontrado")
    if quote.status == "accepted":
        raise Conflict("La oferta está aceptada y vinculada a su versión. Copie el presupuesto para una ampliación.",
                       code="QUOTE_ACCEPTED")
    latest = db.execute(select(QuoteVersion).where(QuoteVersion.quote_id == quote.id)
                        .order_by(QuoteVersion.version_number.desc()).limit(1)).scalar_one()
    if latest.status == "draft":
        raise Conflict("Ya existe una versión en borrador", code="DRAFT_EXISTS", details={"version_id": str(latest.id)})
    version = new_version_row(
        ctx, quote, latest.version_number + 1, parent_version_id=latest.id, price_date=latest.price_date,
        tax_validated=latest.tax_validated, **{f: getattr(latest, f) for f in COPY_VERSION_FIELDS},
    )
    # new_version_row ignora los None: se restauran los campos que estaban vacíos en el origen.
    for f in COPY_VERSION_FIELDS:
        setattr(version, f, getattr(latest, f))
    clone_version_content(ctx, latest, version)
    quote.current_version_id = version.id
    recalc(ctx, version.id)
    audit(ctx, "new_version", "quote", quote.id, f"{quote.number} v{version.version_number}")
    return version


def copy_quote(ctx: Ctx, quote_id: uuid.UUID, data: dict) -> QuoteVersion:
    """Copia un presupuesto como uno nuevo. Las partidas de tarifa se revalorizan a fecha de hoy."""
    db = ctx.db
    source_quote = db.get(QuoteHeader, quote_id)
    if source_quote is None:
        raise NotFound("Presupuesto no encontrado")
    source = db.get(QuoteVersion, source_quote.current_version_id)
    client_id = data.get("client_id") or source_quote.client_id
    client = db.get(Client, client_id)
    if client is None:
        raise NotFound("Cliente no encontrado")
    project_id = data.get("project_id") if "project_id" in data else source_quote.project_id
    if project_id:
        project = db.get(Project, project_id)
        if project is None:
            raise NotFound("Obra no encontrada")
        if project.client_id != client.id:
            project_id = None
    quote = QuoteHeader(company_id=ctx.company_id, number=next_quote_number(ctx),
                        title=data.get("title") or f"{source_quote.title} (copia)", client_id=client.id,
                        project_id=project_id, owner_id=ctx.user.id, status="draft")
    db.add(quote)
    db.flush()
    version = new_version_row(ctx, quote, 1)
    for f in COPY_VERSION_FIELDS:
        setattr(version, f, getattr(source, f))
    version.price_date = date.today()
    version.tax_validated = False
    clone_version_content(ctx, source, version)
    quote.current_version_id = version.id
    record_status(ctx, quote, "draft", f"Copia de {source_quote.number}", version.id)
    edit.reprice_version(ctx, version)
    recalc(ctx, version.id)
    audit(ctx, "copy", "quote", quote.id, f"{quote.number} copia de {source_quote.number}")
    return version


# ------------------------------------------------------------------ plantillas
def save_template(ctx: Ctx, version_id: uuid.UUID, name: str, description: str | None, keep_quantities: bool) -> QuoteTemplate:
    state = load_state(ctx, version_id)
    chapters = []
    for ch in state.chapters:
        items = []
        for i in (x for x in state.items if x.chapter_id == ch.id):
            entry = {"catalog_item_id": str(i.catalog_item_id) if i.catalog_item_id else None, "code": i.code,
                     "description": i.description, "unit": i.unit, "included_in_base": i.included_in_base,
                     "quantity": str(i.quantity) if keep_quantities else "0"}
            if not i.catalog_item_id and i.base_unit_price is not None:
                entry["base_unit_price"] = str(i.base_unit_price)
            items.append(entry)
        chapters.append({"code": ch.code, "name": ch.name, "items": items})
    existing = ctx.db.execute(select(QuoteTemplate).where(QuoteTemplate.name == name)).scalar_one_or_none()
    if existing:
        raise Conflict("Ya existe una plantilla con ese nombre", code="DUPLICATE")
    template = QuoteTemplate(company_id=ctx.company_id, name=name, description=description,
                             content={"chapters": chapters}, created_by=ctx.user.id)
    ctx.db.add(template)
    ctx.db.flush()
    audit(ctx, "create", "quote_template", template.id, name)
    return template


def apply_template(ctx: Ctx, version: QuoteVersion, template_id: uuid.UUID, pctx=None, rules=None) -> int:
    template = ctx.db.get(QuoteTemplate, template_id)
    if template is None or template.company_id != ctx.company_id:
        raise NotFound("Plantilla no encontrada")
    pctx = pctx or edit.pricing_context(ctx, version)
    rules = rules if rules is not None else load_rules(ctx.db)
    count = 0
    for ch in template.content.get("chapters", []):
        chapter = edit.add_chapter(ctx, version, ch["name"])
        for it in ch.get("items", []):
            data = {"chapter_id": chapter.id, "quantity": Decimal(it.get("quantity") or "0"),
                    "included_in_base": it.get("included_in_base", False)}
            if it.get("catalog_item_id"):
                from app.models import CatalogItem

                cat = ctx.db.get(CatalogItem, uuid.UUID(it["catalog_item_id"]))
                if cat is not None:
                    edit.add_item(ctx, version, {**data, "catalog_item_id": cat.id, "description": it.get("description")}, pctx, rules)
                    count += 1
                    continue
            edit.add_item(ctx, version, {
                **data, "code": it.get("code"), "description": it["description"], "unit": it["unit"],
                "base_unit_price": Decimal(it["base_unit_price"]) if it.get("base_unit_price") else None,
            }, pctx, rules)
            count += 1
    return count


# ------------------------------------------------------------------ emisión
def build_snapshot(ctx: Ctx, state_dict: dict, quote: QuoteHeader, issued_by: User | None = None) -> dict:
    db = ctx.db
    company = db.get(Company, ctx.company_id)
    cfg = load_settings(company.settings)
    client = db.get(Client, quote.client_id)
    project = db.get(Project, quote.project_id) if quote.project_id else None
    contact = db.execute(select(ClientContact).where(ClientContact.client_id == client.id)
                         .order_by(ClientContact.is_primary.desc(), ClientContact.name).limit(1)).scalar_one_or_none()
    return {
        "schema": 1,
        "generated_at": datetime.now(UTC).isoformat(),
        "issued_by": {"id": str(issued_by.id), "name": issued_by.full_name} if issued_by else None,
        "company": {
            "name": company.name, "legal_name": company.legal_name, "tax_id": company.tax_id,
            "address": company.address, "city": company.city, "province": company.province,
            "postal_code": company.postal_code, "phone": company.phone, "email": company.email,
            "website": company.website, "bank_account": cfg.bank_account, "pdf_footer": cfg.pdf_footer,
        },
        "client": {
            "id": str(client.id), "name": client.name, "legal_name": client.legal_name, "tax_id": client.tax_id,
            "address": client.address, "city": client.city, "province": client.province,
            "postal_code": client.postal_code, "email": client.email, "phone": client.phone,
            "contact": contact.name if contact else None,
        },
        "project": {
            "id": str(project.id), "code": project.code, "name": project.name, "address": project.address,
            "city": project.city, "province": project.province, "typology": project.typology,
            "surface_m2": str(project.surface_m2) if project.surface_m2 is not None else None,
            "floors_above": project.floors_above, "floors_below": project.floors_below,
        } if project else None,
        "state": state_dict,
    }


def snapshot_hash(snapshot: dict) -> str:
    canonical = json.dumps(snapshot, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def draft_snapshot(ctx: Ctx, version_id: uuid.UUID) -> dict:
    """Snapshot efímero de un borrador para vista previa (no se persiste)."""
    state = load_state(ctx, version_id)
    result, notices = compute(state)
    data = serialize_state(ctx, state, result, notices)
    data["version"]["valid_until"] = (date.today() + timedelta(days=state.version.validity_days)).isoformat()
    return build_snapshot(ctx, data, state.quote)


def issue_version(ctx: Ctx, version_id: uuid.UUID, expected_lock: int | None) -> QuoteVersion:
    """Emite la versión: valida, congela el cálculo en un snapshot con hash SHA-256, genera y guarda
    el PDF y bloquea la versión. Todo en una única transacción."""
    ctx.require("quotes.issue")
    db = ctx.db
    version = edit.locked_version(ctx, version_id, expected_lock)
    db.flush()
    state = load_state(ctx, version.id)
    result, notices = compute(state)
    persist_calculation(ctx, state, result, notices)
    blocking = [n for n in notices if n.severity == "blocking"]
    if blocking:
        raise Unprocessable(
            "El presupuesto tiene incidencias que impiden emitirlo.", code="ISSUE_BLOCKED",
            details=[{"code": n.code, "message": n.message, "item_id": n.item_key} for n in blocking],
        )
    if result.requires_approval and version.approval_status != "approved":
        raise Unprocessable(
            "La oferta requiere aprobación antes de emitirse.", code="APPROVAL_REQUIRED",
            details=[{"code": "APPROVAL_REQUIRED", "message": r} for r in (
                result.approval_reasons if ctx.can("costs.view")
                else ["Las condiciones de esta oferta requieren aprobación de dirección."])],
        )
    quote = state.quote
    now = datetime.now(UTC)
    valid_until = now.date() + timedelta(days=version.validity_days)
    data = serialize_state(ctx, state, result, notices)
    data["version"].update(status="issued", issued_at=now.isoformat(), valid_until=valid_until.isoformat(),
                           lock_version=version.lock_version)
    issuer = db.get(User, ctx.user.id)
    snapshot = build_snapshot(ctx, data, quote, issuer)
    digest = snapshot_hash(snapshot)

    version.status, version.issued_at, version.issued_by = "issued", now, ctx.user.id
    version.valid_until, version.snapshot, version.snapshot_hash = valid_until, snapshot, digest
    db.flush()

    kind = "offer_detailed" if version.offer_format == "detailed" else "offer_global"
    pdf = render_offer_pdf({**snapshot, "hash_preview": f"SHA-256 {digest[:16]}"}, version.offer_format)
    db.add(QuoteDocument(
        company_id=ctx.company_id, version_id=version.id, kind=kind,
        filename=f"{quote.number}-v{version.version_number}-{'desglosada' if kind == 'offer_detailed' else 'global'}.pdf",
        content=pdf, sha256=hashlib.sha256(pdf).hexdigest(), size_bytes=len(pdf), generated_by=ctx.user.id,
    ))
    # Las versiones emitidas anteriores quedan sustituidas (solo cambia su estado).
    db.execute(update(QuoteVersion).where(
        QuoteVersion.quote_id == quote.id, QuoteVersion.id != version.id, QuoteVersion.status == "issued",
    ).values(status="superseded"))
    quote.current_version_id = version.id
    if quote.status == "draft":
        record_status(ctx, quote, "preparing", f"Emitida la versión {version.version_number}", version.id, "draft")
        quote.status = "preparing"
    audit(ctx, "issue", "quote_version", version.id, f"{quote.number} v{version.version_number}",
          {"sha256": digest, "taxable_base": str(result.taxable_base)})
    db.flush()
    return version


def approve_version(ctx: Ctx, version_id: uuid.UUID, expected_lock: int | None, note: str | None) -> QuoteVersion:
    ctx.require("quotes.approve")
    version = edit.locked_version(ctx, version_id, expected_lock)
    ctx.db.flush()
    state = load_state(ctx, version.id)
    result, notices = compute(state)
    persist_calculation(ctx, state, result, notices)
    if not result.requires_approval:
        raise Unprocessable("Esta oferta no requiere aprobación", code="APPROVAL_NOT_REQUIRED")
    version.approval_status, version.approved_by = "approved", ctx.user.id
    version.approved_at, version.approved_base, version.approval_note = datetime.now(UTC), result.taxable_base, note
    audit(ctx, "approve", "quote_version", version.id, f"Aprobada base {result.taxable_base}",
          {"reasons": result.approval_reasons, "note": note})
    ctx.db.flush()
    return version


# ------------------------------------------------------------------ estados comerciales (CRM)
def change_status(ctx: Ctx, quote_id: uuid.UUID, to_status: str, note: str | None = None,
                  version_id: uuid.UUID | None = None, lost_reason: str | None = None) -> QuoteHeader:
    db = ctx.db
    quote = db.execute(select(QuoteHeader).where(QuoteHeader.id == quote_id).with_for_update()).scalar_one_or_none()
    if quote is None:
        raise NotFound("Presupuesto no encontrado")
    if to_status == quote.status:
        return quote
    if to_status not in QUOTE_TRANSITIONS.get(quote.status, set()):
        raise Conflict(
            f"No se puede pasar de «{QUOTE_STATUS_LABELS[quote.status]}» a «{QUOTE_STATUS_LABELS.get(to_status, to_status)}».",
            code="INVALID_TRANSITION", details={"allowed": sorted(QUOTE_TRANSITIONS.get(quote.status, set()))},
        )
    current = db.get(QuoteVersion, quote.current_version_id)
    now = datetime.now(UTC)
    target_version_id = current.id if current else None
    if to_status in ("sent", "pending", "negotiation", "expired"):
        if current is None or current.status == "draft":
            issued = db.execute(select(QuoteVersion.id).where(
                QuoteVersion.quote_id == quote.id, QuoteVersion.status != "draft").limit(1)).first()
            if to_status == "sent" or not issued:
                raise Conflict("Emita la versión actual antes de marcar la oferta como enviada.", code="NOT_ISSUED")
        if to_status == "sent":
            quote.sent_at = now
    if to_status == "accepted":
        if version_id:
            accepted = db.get(QuoteVersion, version_id)
            if accepted is None or accepted.quote_id != quote.id:
                raise NotFound("Versión no encontrada")
        else:
            accepted = db.execute(select(QuoteVersion).where(
                QuoteVersion.quote_id == quote.id, QuoteVersion.status == "issued"
            ).order_by(QuoteVersion.version_number.desc()).limit(1)).scalar_one_or_none()
        if accepted is None or accepted.status not in ("issued", "superseded"):
            raise Conflict("Solo puede aceptarse una versión emitida.", code="NOT_ISSUED")
        draft = db.execute(select(QuoteVersion).where(
            QuoteVersion.quote_id == quote.id, QuoteVersion.status == "draft")).scalar_one_or_none()
        if draft is not None:
            # Un borrador posterior sin emitir deja de tener sentido: la oferta aceptada es la emitida.
            quote.current_version_id = accepted.id
            db.flush()
            db.delete(draft)
            db.flush()
        accepted.status = "accepted"
        quote.accepted_version_id = accepted.id
        quote.current_version_id = accepted.id
        quote.decided_at = now
        quote.probability = 100
        target_version_id = accepted.id
        if quote.project_id:
            link_project_award(ctx, quote, accepted)
    if to_status == "rejected":
        quote.decided_at = now
        quote.lost_reason = lost_reason or note
        quote.probability = 0
    if to_status in ("negotiation", "preparing") and quote.status in ("rejected", "expired"):
        quote.decided_at, quote.lost_reason = None, None
    record_status(ctx, quote, to_status, note, target_version_id, quote.status)
    audit(ctx, "status", "quote", quote.id, f"{quote.number}: {quote.status} → {to_status}")
    quote.status = to_status
    db.flush()
    return quote


def link_project_award(ctx: Ctx, quote: QuoteHeader, version: QuoteVersion) -> None:
    project = ctx.db.get(Project, quote.project_id)
    if project is None:
        return
    base = Decimal(version.snapshot["state"]["totals"]["taxable_base"]) if version.snapshot else None
    project.awarded_version_id = version.id
    project.contract_amount = base
    if project.status in ("prospect", "quoting", "lost"):
        project.status = "won"


def convert_to_project(ctx: Ctx, quote_id: uuid.UUID, data: dict) -> Project:
    """Convierte una oferta aceptada en obra (crea la obra si el presupuesto no tenía)."""
    db = ctx.db
    quote = db.get(QuoteHeader, quote_id)
    if quote is None:
        raise NotFound("Presupuesto no encontrado")
    if quote.status != "accepted" or not quote.accepted_version_id:
        raise Conflict("Solo una oferta aceptada puede convertirse en obra.", code="NOT_ACCEPTED")
    version = db.get(QuoteVersion, quote.accepted_version_id)
    if quote.project_id:
        project = db.get(Project, quote.project_id)
    else:
        year = date.today().year
        n = 1
        while db.execute(select(Project.id).where(Project.code == f"OB-{year}-{n:03d}")).first():
            n += 1
        project = Project(
            company_id=ctx.company_id, client_id=quote.client_id, code=f"OB-{year}-{n:03d}",
            name=data.get("name") or quote.title, province=version.province, surface_m2=version.surface_m2,
            floors_above=version.floors, difficulty=version.difficulty, status="won",
        )
        db.add(project)
        db.flush()
        quote.project_id = project.id
    link_project_award(ctx, quote, version)
    audit(ctx, "convert", "project", project.id, f"{quote.number} → {project.code}")
    db.flush()
    return project


def expire_overdue(ctx: Ctx) -> int:
    """Marca como caducadas las ofertas enviadas/pendientes cuya validez ha vencido."""
    today = date.today()
    rows = ctx.db.execute(
        select(QuoteHeader).join(QuoteVersion, QuoteVersion.id == QuoteHeader.current_version_id)
        .where(QuoteHeader.status.in_(["sent", "pending"]), QuoteVersion.valid_until < today)
    ).scalars().all()
    for quote in rows:
        change_status(ctx, quote.id, "expired", "Caducada automáticamente por fin de validez")
    return len(rows)


def verify_snapshot(version: QuoteVersion) -> bool:
    """Comprueba que el snapshot guardado sigue correspondiendo a su hash SHA-256."""
    return bool(version.snapshot) and snapshot_hash(version.snapshot) == version.snapshot_hash
