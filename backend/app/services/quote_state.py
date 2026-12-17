"""Estado completo de una versión de presupuesto: carga, cálculo, serialización y ocultación de costes.

El estado serializado es la única representación que consumen el editor, el snapshot de emisión
y el generador de PDF. Los costes se eliminan con ``redact`` para usuarios sin ``costs.view``.
"""
from __future__ import annotations

import copy
import uuid
from dataclasses import dataclass, field
from datetime import date, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert

from app.core.deps import Ctx
from app.core.errors import NotFound
from app.domain.calculator import (
    ItemInput,
    Notice,
    QuoteInput,
    QuoteResult,
    ResourceInput,
    calculate_quote,
    max_discount_pct_for_margin,
    negotiation_scenarios,
)
from app.domain.enums import RESPONSIBLE_LABELS
from app.domain.money import money
from app.domain.tariffs import Factors
from app.domain.taxes import TAX_LEGAL_NOTES, TAX_MODE_LABELS
from app.models import (
    Client,
    ItemResource,
    MaterialAssignment,
    Project,
    QuoteCalculation,
    QuoteChapter,
    QuoteHeader,
    QuoteItem,
    QuoteVersion,
    User,
)

# Avisos que revelan información de costes: se ocultan sin permiso costs.view.
COST_NOTICE_CODES = {"COST_MISSING", "COST_ESTIMATED", "SELLING_AT_LOSS", "DOUBLE_COST_RISK"}
ITEM_COST_FIELDS = (
    "cost_source", "manual_unit_cost", "estimated_unit_cost", "direct_cost", "subcontract_cost", "imputable_cost",
    "client_supplied_value", "excluded_value", "profit", "margin_pct",
)
VERSION_COST_FIELDS = ("target_margin_pct", "min_margin_pct", "max_discount_pct", "indirect_cost_pct", "notes_internal")
RESOURCE_COST_FIELDS = ("unit_cost", "amount")


@dataclass
class VersionState:
    quote: QuoteHeader
    version: QuoteVersion
    chapters: list[QuoteChapter] = field(default_factory=list)
    items: list[QuoteItem] = field(default_factory=list)
    resources: dict[uuid.UUID, list[ItemResource]] = field(default_factory=dict)
    assignments: list[MaterialAssignment] = field(default_factory=list)


def load_state(ctx: Ctx, version_id: uuid.UUID) -> VersionState:
    db = ctx.db
    version = db.get(QuoteVersion, version_id)
    if version is None or version.company_id != ctx.company_id:
        raise NotFound("Versión de presupuesto no encontrada")
    quote = db.get(QuoteHeader, version.quote_id)
    chapters = list(db.execute(
        select(QuoteChapter).where(QuoteChapter.version_id == version.id).order_by(QuoteChapter.position, QuoteChapter.id)
    ).scalars())
    order = {c.id: i for i, c in enumerate(chapters)}
    items = list(db.execute(select(QuoteItem).where(QuoteItem.version_id == version.id)).scalars())
    items.sort(key=lambda i: (order.get(i.chapter_id, 0), i.position, i.created_at, str(i.id)))
    resources: dict[uuid.UUID, list[ItemResource]] = {}
    for r in db.execute(
        select(ItemResource).where(ItemResource.version_id == version.id).order_by(ItemResource.position, ItemResource.id)
    ).scalars():
        resources.setdefault(r.item_id, []).append(r)
    assignments = list(db.execute(
        select(MaterialAssignment).where(MaterialAssignment.version_id == version.id)
    ).scalars())
    return VersionState(quote, version, chapters, items, resources, assignments)


def build_input(state: VersionState) -> QuoteInput:
    v = state.version
    global_cfg = {a.target: a.responsible for a in state.assignments if a.item_id is None}
    overrides: dict[uuid.UUID, dict[str, str]] = {}
    for a in state.assignments:
        if a.item_id is not None:
            overrides.setdefault(a.item_id, {})[a.target] = a.responsible
    items = tuple(
        ItemInput(
            key=str(i.id), description=i.description, unit=i.unit, quantity=i.quantity,
            base_unit_price=i.base_unit_price,
            factors=Factors(i.factor_volume, i.factor_floors, i.factor_difficulty, i.factor_location),
            extras_amount=i.extras_amount, discount_pct=i.discount_pct, discount_amount=i.discount_amount,
            included_in_base=i.included_in_base,
            catalog_code=i.code if i.catalog_item_id else None,
            covers_codes=tuple(i.covers_codes or ()), duplicate_ack=i.duplicate_ack,
            resources=tuple(
                ResourceInput(key=str(r.id), type=r.type, name=r.name, unit=r.unit,
                              quantity_per_unit=r.quantity_per_unit, unit_cost=r.unit_cost, code=r.code)
                for r in state.resources.get(i.id, [])
            ),
            manual_unit_cost=i.manual_unit_cost, estimated_unit_cost=i.estimated_unit_cost,
            is_subcontract=i.is_subcontract, overrides=overrides.get(i.id, {}), code=i.code,
        )
        for i in state.items
    )
    return QuoteInput(
        items=items, global_assignments=global_cfg, discount_pct=v.discount_pct, discount_amount=v.discount_amount,
        indirect_cost_pct=v.indirect_cost_pct, tax_mode=v.tax_mode, tax_rate=v.tax_rate,
        target_margin_pct=v.target_margin_pct, min_margin_pct=v.min_margin_pct, max_discount_pct=v.max_discount_pct,
    )


def service_notices(state: VersionState, result: QuoteResult) -> list[Notice]:
    """Avisos que dependen de datos de persistencia (tarifas, fiscalidad), no del cálculo puro."""
    notices: list[Notice] = []
    for i in state.items:
        if i.included_in_base:
            continue
        if i.tariff_status == "expired":
            notices.append(Notice("TARIFF_EXPIRED", f"«{i.description}»: {i.tariff_warning or 'tarifa caducada'}",
                                  "blocking", str(i.id)))
        elif i.tariff_status == "ok" and i.tariff_warning:
            notices.append(Notice("TARIFF_NOTICE", f"«{i.description}»: {i.tariff_warning}", "info", str(i.id)))
    if not state.items:
        notices.append(Notice("EMPTY_QUOTE", "El presupuesto no tiene partidas.", "blocking"))
    elif result.subtotal <= 0:
        notices.append(Notice("ZERO_TOTAL", "El importe del presupuesto es cero.", "blocking"))
    if not state.version.tax_validated:
        notices.append(Notice(
            "TAX_NOT_VALIDATED",
            "El tratamiento fiscal de esta operación está pendiente de validación.", "blocking",
        ))
    return notices


def compute(state: VersionState) -> tuple[QuoteResult, list[Notice]]:
    result = calculate_quote(build_input(state))
    return result, [*result.notices, *service_notices(state, result)]


def persist_calculation(ctx: Ctx, state: VersionState, result: QuoteResult, notices: list[Notice]) -> None:
    """Guarda el último cálculo y sincroniza el estado de aprobación. Solo en borradores."""
    v = state.version
    if v.status != "draft":
        return
    if not result.requires_approval:
        v.approval_status, v.approved_by, v.approved_at, v.approved_base = "not_required", None, None, None
    elif v.approval_status == "approved" and v.approved_base == result.taxable_base:
        pass  # la aprobación sigue vigente para este mismo importe
    else:
        v.approval_status, v.approved_by, v.approved_at, v.approved_base = "required", None, None, None
    values = dict(
        subtotal=result.subtotal, discount_total=result.discount_total, taxable_base=result.taxable_base,
        tax_amount=result.tax.tax_amount, total=result.total, direct_cost=result.direct_cost,
        subcontract_cost=result.subcontract_cost, indirect_cost=result.indirect_cost, total_cost=result.total_cost,
        client_supplied_value=result.client_supplied_value, profit=result.profit, margin_pct=result.margin_pct,
        markup_pct=result.markup_pct, target_price=result.target_price, min_price=result.min_price,
        cost_complete=result.cost_complete,
        blocking_count=sum(1 for n in notices if n.severity == "blocking"),
        detail={"cost_by_type": {k: str(val) for k, val in result.cost_by_type.items()},
                "approval_reasons": result.approval_reasons},
        calculated_at=datetime.now().astimezone(),
    )
    stmt = pg_insert(QuoteCalculation).values(id=uuid.uuid4(), company_id=ctx.company_id, version_id=v.id, **values)
    ctx.db.execute(stmt.on_conflict_do_update(constraint="uq_quote_calculations_version", set_=values))
    ctx.db.flush()


# ------------------------------------------------------------------ serialización
def _s(value: Any) -> Any:
    if value is None:
        return None
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, uuid.UUID):
        return str(value)
    if isinstance(value, datetime | date):
        return value.isoformat()
    return value


def _cols(obj: Any, names: tuple[str, ...] | list[str]) -> dict:
    return {n: _s(getattr(obj, n)) for n in names}


VERSION_FIELDS = (
    "id", "quote_id", "version_number", "parent_version_id", "status", "mode", "offer_format", "price_date",
    "surface_m2", "floors", "difficulty", "province", "discount_pct", "discount_amount", "discount_note", "tax_mode",
    "tax_rate", "tax_validated", "target_margin_pct", "min_margin_pct", "max_discount_pct", "indirect_cost_pct",
    "validity_days", "payment_terms", "execution_time", "conditions", "exclusions", "notes_internal",
    "approval_status", "approval_note", "approved_at", "lock_version", "issued_at", "valid_until", "snapshot_hash",
    "created_at", "updated_at",
)
ITEM_FIELDS = (
    "id", "chapter_id", "position", "catalog_item_id", "code", "description", "unit", "quantity", "measurement_note",
    "price_source", "tariff_id", "tariff_status", "tariff_warning", "base_unit_price", "factors_manual",
    "factor_volume", "factor_floors", "factor_difficulty", "factor_location", "extras_amount", "extras_note",
    "discount_pct", "discount_amount", "covers_codes", "included_in_base", "duplicate_ack", "manual_unit_cost",
    "estimated_unit_cost", "is_subcontract", "notes",
)


def serialize_state(ctx: Ctx, state: VersionState, result: QuoteResult, notices: list[Notice]) -> dict:
    """Estado completo (con costes). Aplicar ``redact`` antes de devolverlo a quien no pueda verlos."""
    db = ctx.db
    q, v = state.quote, state.version
    client = db.get(Client, q.client_id)
    project = db.get(Project, q.project_id) if q.project_id else None
    owner = db.get(User, q.owner_id)
    by_key = {r.key: r for r in result.items}

    items_out: list[dict] = []
    chapter_totals: dict[str, Decimal] = {}
    chapter_costs: dict[str, Decimal] = {}
    obligations: dict[tuple[str, str, str], dict] = {}
    for item in state.items:
        r = by_key[str(item.id)]
        overrides = {a.target: a.responsible for a in state.assignments if a.item_id == item.id}
        resources = []
        for res_row, res in zip(state.resources.get(item.id, []), r.resources, strict=True):
            resources.append({
                "id": str(res_row.id), "resource_id": _s(res_row.resource_id), "code": res.code, "name": res.name,
                "type": res.type, "unit": res.unit, "quantity_per_unit": str(res.quantity_per_unit),
                "total_quantity": str(res.total_quantity), "unit_cost": str(res.unit_cost), "amount": str(res.amount),
                "responsible": res.responsible, "responsible_source": res.responsible_source, "bucket": res.bucket,
            })
            if res.responsible in ("client", "not_included", "pending"):
                key = (res.responsible, res.name, res.unit)
                entry = obligations.setdefault(key, {
                    "responsible": res.responsible, "name": res.name, "unit": res.unit, "type": res.type,
                    "quantity": Decimal(0),
                })
                entry["quantity"] += res.total_quantity
        cid = str(item.chapter_id)
        chapter_totals[cid] = chapter_totals.get(cid, money(0)) + r.final_amount
        chapter_costs[cid] = chapter_costs.get(cid, money(0)) + r.imputable_cost
        items_out.append({
            **_cols(item, ITEM_FIELDS),
            "unit_price": _s(r.unit_price), "combined_factor": str(r.combined_factor),
            "base_amount": str(r.base_amount), "discount": str(r.discount), "final_amount": str(r.final_amount),
            "price_status": r.price_status, "cost_source": r.cost_source, "direct_cost": str(r.direct_cost),
            "subcontract_cost": str(r.subcontract_cost), "imputable_cost": str(r.imputable_cost),
            "client_supplied_value": str(r.client_supplied_value), "excluded_value": str(r.excluded_value),
            "profit": str(r.profit), "margin_pct": _s(r.margin_pct), "resources": resources, "overrides": overrides,
        })

    scenarios = negotiation_scenarios(result.subtotal, result.total_cost, v.min_margin_pct, v.max_discount_pct)
    return {
        "quote": {
            **_cols(q, ("id", "number", "title", "status", "client_id", "project_id", "owner_id", "current_version_id",
                        "accepted_version_id", "probability", "expected_close", "next_action", "next_action_at",
                        "lost_reason", "sent_at", "decided_at", "is_demo")),
            "client_name": client.name if client else None,
            "project_name": project.name if project else None,
            "project_code": project.code if project else None,
            "owner_name": owner.full_name if owner else None,
        },
        "version": _cols(v, VERSION_FIELDS),
        "chapters": [{
            **_cols(c, ("id", "position", "code", "name")),
            "subtotal": str(chapter_totals.get(str(c.id), money(0))),
            "cost": str(chapter_costs.get(str(c.id), money(0))),
        } for c in state.chapters],
        "items": items_out,
        "global_assignments": {a.target: a.responsible for a in state.assignments if a.item_id is None},
        "totals": {
            "subtotal": str(result.subtotal), "discount_total": str(result.discount_total),
            "discount_effective_pct": str(result.discount_effective_pct), "taxable_base": str(result.taxable_base),
            "tax_mode": result.tax.mode, "tax_mode_label": TAX_MODE_LABELS.get(result.tax.mode, result.tax.mode),
            "tax_rate": str(result.tax.rate), "tax_amount": str(result.tax.tax_amount), "total": str(result.total),
            "tax_legal_note": TAX_LEGAL_NOTES.get(result.tax.mode),
        },
        "economics": {
            "direct_cost": str(result.direct_cost), "subcontract_cost": str(result.subcontract_cost),
            "indirect_cost": str(result.indirect_cost), "total_cost": str(result.total_cost),
            "client_supplied_value": str(result.client_supplied_value), "excluded_value": str(result.excluded_value),
            "pending_value": str(result.pending_value),
            "cost_by_type": {k: str(val) for k, val in sorted(result.cost_by_type.items())},
            "profit": str(result.profit), "margin_pct": _s(result.margin_pct), "markup_pct": _s(result.markup_pct),
            "target_price": str(result.target_price), "min_price": str(result.min_price),
            "below_min_price": result.below_min_price, "cost_complete": result.cost_complete,
            "max_discount_pct_for_min_margin": str(
                max_discount_pct_for_margin(result.subtotal, result.total_cost, v.min_margin_pct)),
            "scenarios": [{
                "discount_pct": str(s.discount_pct), "price": str(s.price), "profit": str(s.profit),
                "margin_pct": _s(s.margin_pct), "markup_pct": _s(s.markup_pct), "status": s.status,
            } for s in scenarios],
        },
        "approval": {"required": result.requires_approval, "status": v.approval_status,
                     "reasons": list(result.approval_reasons)},
        "notices": [{"code": n.code, "message": n.message, "severity": n.severity, "item_id": n.item_key}
                    for n in notices],
        "obligations": [
            {**o, "quantity": str(o["quantity"]), "responsible_label": RESPONSIBLE_LABELS[o["responsible"]]}
            for o in sorted(obligations.values(), key=lambda o: (o["responsible"], o["name"]))
        ],
    }


def redact(state: dict) -> dict:
    """Elimina costes, márgenes y cualquier dato del que puedan deducirse."""
    out = copy.deepcopy(state)
    out.pop("economics", None)
    for name in VERSION_COST_FIELDS:
        out["version"].pop(name, None)
    for chapter in out["chapters"]:
        chapter.pop("cost", None)
    for item in out["items"]:
        for name in ITEM_COST_FIELDS:
            item.pop(name, None)
        for res in item["resources"]:
            for name in RESOURCE_COST_FIELDS:
                res.pop(name, None)
    out["notices"] = [n for n in out["notices"] if n["code"] not in COST_NOTICE_CODES]
    if out["approval"]["required"]:
        out["approval"]["reasons"] = ["Las condiciones de esta oferta requieren aprobación de dirección."]
    return out


def view_state(ctx: Ctx, state: dict, version: QuoteVersion, quote: QuoteHeader) -> dict:
    """Estado tal y como lo ve el usuario actual, con sus capacidades."""
    out = state if ctx.can("costs.view") else redact(state)
    out = {**out}
    is_draft = version.status == "draft"
    out["can"] = {
        "view_costs": ctx.can("costs.view"),
        "edit": is_draft and ctx.can("quotes.write"),
        "issue": is_draft and ctx.can("quotes.issue"),
        "approve": is_draft and ctx.can("quotes.approve"),
        "new_version": (not is_draft) and ctx.can("quotes.write") and quote.status != "accepted"
        and quote.current_version_id == version.id,
    }
    return out


def current_view(ctx: Ctx, version_id: uuid.UUID) -> dict:
    """Vista de una versión: calculada en vivo si es borrador, desde el snapshot si está emitida."""
    version = ctx.db.get(QuoteVersion, version_id)
    if version is None or version.company_id != ctx.company_id:
        raise NotFound("Versión de presupuesto no encontrada")
    quote = ctx.db.get(QuoteHeader, version.quote_id)
    if version.status != "draft" and version.snapshot:
        state = copy.deepcopy(version.snapshot["state"])
        # Lo comercial (estado CRM) sí evoluciona tras la emisión; lo económico no.
        state["quote"].update({k: _s(getattr(quote, k)) for k in (
            "status", "current_version_id", "accepted_version_id", "probability", "expected_close", "next_action",
            "next_action_at", "lost_reason", "sent_at", "decided_at")})
        state["version"]["status"] = version.status
        state["version"]["snapshot_hash"] = version.snapshot_hash
        return view_state(ctx, state, version, quote)
    loaded = load_state(ctx, version_id)
    result, notices = compute(loaded)
    return view_state(ctx, serialize_state(ctx, loaded, result, notices), version, quote)
