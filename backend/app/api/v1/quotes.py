from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Any, Literal

from fastapi import APIRouter, Depends, File, Header, Query, Response, UploadFile
from pydantic import Field, model_validator
from sqlalchemy import func, select

from app.core.audit import audit
from app.core.deps import Ctx, require
from app.core.errors import Conflict, NotFound, Unprocessable
from app.core.pagination import One, Page, PageParams, Schema, apply_search, paginate
from app.models import (
    CatalogItem,
    Client,
    Project,
    QuoteCalculation,
    QuoteChapter,
    QuoteDocument,
    QuoteHeader,
    QuoteStatusHistory,
    QuoteTemplate,
    QuoteVersion,
    User,
)
from app.services import quote_edit as edit
from app.services import quote_lifecycle as life
from app.services.imports import UNITS, norm, parse_decimal, parse_table
from app.services.pdf import render_offer_html, render_offer_pdf
from app.services.quote_state import current_view

from .common import get_or_404, patch

router = APIRouter(tags=["Presupuestos"])

UnitT = Literal["m2", "m3", "kg", "ml", "ud", "h"]
Responsible = Literal["livanza", "client", "subcontractor", "pending", "not_included"]
QuoteStatusT = Literal["draft", "preparing", "sent", "pending", "negotiation", "accepted", "rejected", "expired"]
Qty = Field(ge=0, max_digits=18, decimal_places=6)
OptQty = Field(None, ge=0, max_digits=18, decimal_places=6)
State = One[dict[str, Any]]
LOCK_DOC = "Versión de bloqueo (lock_version) que el cliente tiene cargada. Si no coincide se responde 409."


def if_match(value: str | None = Header(None, alias="If-Match", description=LOCK_DOC)) -> int | None:
    if value is None:
        return None
    try:
        return int(value.strip('"'))
    except ValueError as exc:
        raise Unprocessable("Cabecera If-Match no válida", code="LOCK_REQUIRED") from exc


# ------------------------------------------------------------------ esquemas
class NewItem(Schema):
    chapter_id: uuid.UUID | None = None
    chapter_name: str | None = Field(None, max_length=200)
    catalog_item_id: uuid.UUID | None = None
    code: str | None = Field(None, max_length=40)
    description: str | None = Field(None, max_length=2000)
    unit: UnitT | None = None
    quantity: Decimal | None = OptQty
    base_unit_price: Decimal | None = OptQty
    manual_unit_cost: Decimal | None = OptQty
    included_in_base: bool = False
    is_subcontract: bool = False
    measurement_note: str | None = None

    @model_validator(mode="after")
    def _kind(self):
        if not self.catalog_item_id and (not self.description or not self.unit):
            raise ValueError("Indique una partida de catálogo o bien descripción y unidad")
        return self


class QuoteCreate(Schema):
    client_id: uuid.UUID
    project_id: uuid.UUID | None = None
    title: str = Field(min_length=1, max_length=240)
    mode: Literal["quick_m2", "custom", "detailed", "combined"] = "custom"
    offer_format: Literal["global", "detailed"] = "global"
    surface_m2: Decimal | None = OptQty
    floors: int | None = Field(None, ge=0, le=250)
    difficulty: Literal["baja", "media", "alta", "muy_alta"] | None = None
    province: str | None = Field(None, max_length=80)
    base_catalog_item_id: uuid.UUID | None = Field(None, description="Partida base €/m² (modo rápido o combinado)")
    base_quantity: Decimal | None = OptQty
    items: list[NewItem] = Field(default_factory=list, max_length=500)
    template_id: uuid.UUID | None = None
    materials: dict[str, Responsible] = Field(default_factory=dict, description="Responsables globales por tipo de recurso")

    @model_validator(mode="after")
    def _mode(self):
        if self.mode == "quick_m2" and not self.base_catalog_item_id:
            raise ValueError("El modo rápido necesita la partida base por m²")
        return self


class QuotePatch(Schema):
    title: str | None = Field(None, min_length=1, max_length=240)
    owner_id: uuid.UUID | None = None
    probability: int | None = Field(None, ge=0, le=100)
    expected_close: date | None = None
    next_action: str | None = Field(None, max_length=300)
    next_action_at: date | None = None


class VersionPatch(Schema):
    mode: Literal["quick_m2", "custom", "detailed", "combined"] | None = None
    offer_format: Literal["global", "detailed"] | None = None
    price_date: date | None = None
    surface_m2: Decimal | None = OptQty
    floors: int | None = Field(None, ge=0, le=250)
    difficulty: Literal["baja", "media", "alta", "muy_alta"] | None = None
    province: str | None = Field(None, max_length=80)
    discount_pct: Decimal | None = Field(None, ge=0, le=100, max_digits=7, decimal_places=4)
    discount_amount: Decimal | None = Field(None, ge=0, max_digits=18, decimal_places=2)
    discount_note: str | None = Field(None, max_length=300)
    tax_mode: Literal["iva_general", "iva_reducido", "inversion_sujeto_pasivo", "exento", "custom"] | None = None
    tax_rate: Decimal | None = Field(None, ge=0, le=100, max_digits=7, decimal_places=4)
    tax_validated: bool | None = None
    target_margin_pct: Decimal | None = Field(None, ge=0, lt=100, max_digits=7, decimal_places=4)
    min_margin_pct: Decimal | None = Field(None, ge=0, lt=100, max_digits=7, decimal_places=4)
    max_discount_pct: Decimal | None = Field(None, ge=0, le=100, max_digits=7, decimal_places=4)
    indirect_cost_pct: Decimal | None = Field(None, ge=0, le=100, max_digits=7, decimal_places=4)
    validity_days: int | None = Field(None, ge=1, le=365)
    payment_terms: str | None = None
    execution_time: str | None = Field(None, max_length=200)
    conditions: str | None = None
    exclusions: str | None = None
    notes_internal: str | None = None


NULLABLE_VERSION = {"surface_m2", "floors", "difficulty", "province", "discount_note", "payment_terms",
                    "execution_time", "conditions", "exclusions", "notes_internal"}


class ChapterIn(Schema):
    name: str = Field(min_length=1, max_length=200)
    code: str | None = Field(None, max_length=20)


class ItemPatch(Schema):
    chapter_id: uuid.UUID | None = None
    code: str | None = Field(None, max_length=40)
    description: str | None = Field(None, min_length=1, max_length=2000)
    unit: UnitT | None = None
    quantity: Decimal | None = OptQty
    measurement_note: str | None = None
    base_unit_price: Decimal | None = OptQty
    factor_volume: Decimal | None = Field(None, gt=0, le=10, max_digits=10, decimal_places=6)
    factor_floors: Decimal | None = Field(None, gt=0, le=10, max_digits=10, decimal_places=6)
    factor_difficulty: Decimal | None = Field(None, gt=0, le=10, max_digits=10, decimal_places=6)
    factor_location: Decimal | None = Field(None, gt=0, le=10, max_digits=10, decimal_places=6)
    factors_manual: bool | None = None
    extras_amount: Decimal | None = Field(None, ge=0, max_digits=18, decimal_places=2)
    extras_note: str | None = Field(None, max_length=300)
    discount_pct: Decimal | None = Field(None, ge=0, le=100, max_digits=7, decimal_places=4)
    discount_amount: Decimal | None = Field(None, ge=0, max_digits=18, decimal_places=2)
    included_in_base: bool | None = None
    duplicate_ack: bool | None = None
    manual_unit_cost: Decimal | None = OptQty
    is_subcontract: bool | None = None
    notes: str | None = None
    restore_tariff: bool = Field(False, description="Recupera precio y coeficientes de la tarifa vigente")
    reset_factors: bool = False
    confirm_price: bool = Field(False, description="Confirma manualmente un precio de tarifa caducada")


NULLABLE_ITEM = {"measurement_note", "base_unit_price", "extras_note", "manual_unit_cost", "notes"}


class ResourceLine(Schema):
    id: uuid.UUID | None = None
    resource_id: uuid.UUID | None = None
    code: str | None = Field(None, max_length=40)
    name: str | None = Field(None, max_length=200)
    type: Literal["material", "labor", "machinery", "consumable", "transport", "subcontract"] | None = None
    unit: UnitT | None = None
    quantity_per_unit: Decimal = Qty
    unit_cost: Decimal | None = OptQty


class AssignmentsIn(Schema):
    assignments: dict[str, Responsible] = Field(
        description="Claves: «*», «type:<tipo de recurso>» o «resource:<id>» (solo en excepciones de partida)")


class BulkIn(Schema):
    item_ids: list[uuid.UUID] = Field(min_length=1, max_length=500)
    action: Literal["patch", "delete", "duplicate", "materials"] = "patch"
    patch: ItemPatch | None = None
    assignments: dict[str, Responsible] | None = None


class ReorderIn(Schema):
    chapters: list[uuid.UUID] | None = None
    items: dict[uuid.UUID, list[uuid.UUID]] | None = None


class StatusIn(Schema):
    status: QuoteStatusT
    note: str | None = Field(None, max_length=400)
    version_id: uuid.UUID | None = None
    lost_reason: str | None = Field(None, max_length=300)


class CopyIn(Schema):
    title: str | None = Field(None, max_length=240)
    client_id: uuid.UUID | None = None
    project_id: uuid.UUID | None = None


class TemplateIn(Schema):
    name: str = Field(min_length=1, max_length=160)
    description: str | None = Field(None, max_length=400)
    keep_quantities: bool = False


class TemplateOut(Schema):
    id: uuid.UUID
    name: str
    description: str | None
    chapters: int
    items: int
    created_at: datetime


class ApproveIn(Schema):
    note: str | None = Field(None, max_length=400)


class QuoteRow(Schema):
    id: uuid.UUID
    number: str
    title: str
    status: QuoteStatusT
    client_id: uuid.UUID
    client_name: str
    project_id: uuid.UUID | None
    project_name: str | None
    owner_name: str | None
    owner_id: uuid.UUID
    current_version_id: uuid.UUID | None
    accepted_version_id: uuid.UUID | None
    expected_close: date | None
    lost_reason: str | None
    sent_at: datetime | None
    decided_at: datetime | None
    version_number: int | None
    version_status: str | None
    taxable_base: Decimal | None
    total: Decimal | None
    margin_pct: Decimal | None = Field(None, description="Solo con permiso costs.view")
    valid_until: date | None
    overdue: bool
    probability: int | None
    next_action: str | None
    next_action_at: date | None
    is_demo: bool
    created_at: datetime
    updated_at: datetime


class DocumentOut(Schema):
    id: uuid.UUID
    kind: str
    filename: str
    sha256: str
    size_bytes: int
    created_at: datetime


class VersionRow(Schema):
    id: uuid.UUID
    version_number: int
    status: str
    offer_format: str
    issued_at: datetime | None
    issued_by_name: str | None
    valid_until: date | None
    snapshot_hash: str | None
    integrity_ok: bool | None
    taxable_base: Decimal | None
    total: Decimal | None
    margin_pct: Decimal | None = None
    created_at: datetime
    documents: list[DocumentOut]


class StatusEntry(Schema):
    from_status: str | None
    to_status: str
    note: str | None
    version_id: uuid.UUID | None
    changed_by_name: str | None
    changed_at: datetime


class QuoteDetail(Schema):
    quote: QuoteRow
    versions: list[VersionRow]
    status_history: list[StatusEntry]
    allowed_transitions: list[str]


# ------------------------------------------------------------------ cabeceras
def _quote_query():
    return (
        select(QuoteHeader, Client.name, Project.name, User.full_name, QuoteVersion, QuoteCalculation)
        .join(Client, Client.id == QuoteHeader.client_id)
        .outerjoin(Project, Project.id == QuoteHeader.project_id)
        .outerjoin(User, User.id == QuoteHeader.owner_id)
        .outerjoin(QuoteVersion, QuoteVersion.id == QuoteHeader.current_version_id)
        .outerjoin(QuoteCalculation, QuoteCalculation.version_id == QuoteHeader.current_version_id)
    )


def _quote_row(ctx: Ctx, row) -> dict:
    q, client_name, project_name, owner_name, version, calc = row
    today = date.today()
    return {
        **{c.key: getattr(q, c.key) for c in QuoteHeader.__table__.columns},
        "client_name": client_name, "project_name": project_name, "owner_name": owner_name,
        "version_number": version.version_number if version else None,
        "version_status": version.status if version else None,
        "taxable_base": calc.taxable_base if calc else None, "total": calc.total if calc else None,
        "margin_pct": calc.margin_pct if (calc and ctx.can("costs.view")) else None,
        "valid_until": version.valid_until if version else None,
        "overdue": bool(version and version.valid_until and version.valid_until < today
                        and q.status in ("sent", "pending", "negotiation")),
    }


@router.get("/quotes", response_model=Page[QuoteRow], summary="Listar presupuestos")
def list_quotes(
    params: PageParams = Depends(), ctx: Ctx = Depends(require("quotes.read")),
    status: list[QuoteStatusT] | None = Query(None), client_id: uuid.UUID | None = None,
    project_id: uuid.UUID | None = None, owner_id: uuid.UUID | None = None,
):
    stmt = apply_search(_quote_query(), params.q, [QuoteHeader.number, QuoteHeader.title, Client.name, Project.name])
    if status:
        stmt = stmt.where(QuoteHeader.status.in_(status))
    if client_id:
        stmt = stmt.where(QuoteHeader.client_id == client_id)
    if project_id:
        stmt = stmt.where(QuoteHeader.project_id == project_id)
    if owner_id:
        stmt = stmt.where(QuoteHeader.owner_id == owner_id)
    rows, meta = paginate(ctx.db, stmt, params, {
        "number": QuoteHeader.number, "title": QuoteHeader.title, "client": Client.name, "status": QuoteHeader.status,
        "taxable_base": QuoteCalculation.taxable_base, "created_at": QuoteHeader.created_at,
        "updated_at": QuoteHeader.updated_at, "valid_until": QuoteVersion.valid_until,
        "next_action_at": QuoteHeader.next_action_at,
    }, "-created_at", scalars=False)
    return {"data": [_quote_row(ctx, r) for r in rows], "meta": meta}


@router.post("/quotes", response_model=State, status_code=201, summary="Crear presupuesto (asistente)",
             description="Crea cabecera y versión 1 en borrador. Las partidas de catálogo toman el precio de la "
                         "tarifa aplicable; si no existe, el precio queda vacío y debe introducirse a mano.")
def create_quote(body: QuoteCreate, ctx: Ctx = Depends(require("quotes.write"))):
    version = life.create_quote(ctx, body.model_dump())
    return {"data": current_view(ctx, version.id)}


@router.get("/quotes/{quote_id}", response_model=One[QuoteDetail], summary="Presupuesto con historial de versiones")
def get_quote(quote_id: uuid.UUID, ctx: Ctx = Depends(require("quotes.read"))):
    row = ctx.db.execute(_quote_query().where(QuoteHeader.id == quote_id)).first()
    if not row:
        raise NotFound("Presupuesto no encontrado")
    quote = row[0]
    show_costs = ctx.can("costs.view")
    versions = ctx.db.execute(
        select(QuoteVersion, QuoteCalculation, User.full_name)
        .outerjoin(QuoteCalculation, QuoteCalculation.version_id == QuoteVersion.id)
        .outerjoin(User, User.id == QuoteVersion.issued_by)
        .where(QuoteVersion.quote_id == quote.id).order_by(QuoteVersion.version_number.desc())
    ).all()
    docs: dict[uuid.UUID, list] = {}
    for d in ctx.db.execute(select(QuoteDocument).join(QuoteVersion, QuoteVersion.id == QuoteDocument.version_id)
                            .where(QuoteVersion.quote_id == quote.id)).scalars():
        docs.setdefault(d.version_id, []).append(d)
    history = ctx.db.execute(
        select(QuoteStatusHistory, User.full_name).outerjoin(User, User.id == QuoteStatusHistory.changed_by)
        .where(QuoteStatusHistory.quote_id == quote.id).order_by(QuoteStatusHistory.changed_at.desc())
    ).all()
    from app.domain.enums import QUOTE_TRANSITIONS

    return {"data": {
        "quote": _quote_row(ctx, row),
        "versions": [{
            "id": v.id, "version_number": v.version_number, "status": v.status, "offer_format": v.offer_format,
            "issued_at": v.issued_at, "issued_by_name": issuer, "valid_until": v.valid_until,
            "snapshot_hash": v.snapshot_hash,
            "integrity_ok": life.verify_snapshot(v) if v.status != "draft" else None,
            "taxable_base": calc.taxable_base if calc else None, "total": calc.total if calc else None,
            "margin_pct": calc.margin_pct if (calc and show_costs) else None, "created_at": v.created_at,
            "documents": docs.get(v.id, []),
        } for v, calc, issuer in versions],
        "status_history": [{
            "from_status": h.from_status, "to_status": h.to_status, "note": h.note, "version_id": h.version_id,
            "changed_by_name": name, "changed_at": h.changed_at,
        } for h, name in history],
        "allowed_transitions": sorted(QUOTE_TRANSITIONS.get(quote.status, set())) if ctx.can("crm.write") else [],
    }}


@router.patch("/quotes/{quote_id}", response_model=One[QuoteRow], summary="Editar datos comerciales del presupuesto")
def update_quote(quote_id: uuid.UUID, body: QuotePatch, ctx: Ctx = Depends(require("quotes.write"))):
    quote = get_or_404(ctx, QuoteHeader, quote_id, "Presupuesto")
    data = body.model_dump(exclude_unset=True)
    for key in ("title", "owner_id"):
        if key in data and data[key] is None:
            data.pop(key)
    if "owner_id" in data:
        get_or_404(ctx, User, data["owner_id"], "Usuario")
    patch(ctx, quote, data, "quote", "number")
    return {"data": _quote_row(ctx, ctx.db.execute(_quote_query().where(QuoteHeader.id == quote.id)).first())}


@router.delete("/quotes/{quote_id}", status_code=204, summary="Eliminar un presupuesto nunca emitido")
def delete_quote(quote_id: uuid.UUID, ctx: Ctx = Depends(require("quotes.write"))):
    quote = get_or_404(ctx, QuoteHeader, quote_id, "Presupuesto")
    issued = ctx.db.execute(select(func.count()).select_from(QuoteVersion).where(
        QuoteVersion.quote_id == quote.id, QuoteVersion.status != "draft")).scalar_one()
    if issued:
        raise Conflict("El presupuesto tiene versiones emitidas y forma parte del histórico: no puede eliminarse.",
                       code="HAS_ISSUED_VERSIONS")
    audit(ctx, "delete", "quote", quote.id, f"{quote.number} · {quote.title}")
    quote.current_version_id = None
    ctx.db.flush()
    ctx.db.delete(quote)


@router.post("/quotes/{quote_id}/versions", response_model=State, status_code=201,
             summary="Crear nueva versión en borrador a partir de la última")
def new_version(quote_id: uuid.UUID, ctx: Ctx = Depends(require("quotes.write"))):
    version = life.create_new_version(ctx, quote_id)
    return {"data": current_view(ctx, version.id)}


@router.post("/quotes/{quote_id}/copy", response_model=State, status_code=201, summary="Copiar como presupuesto nuevo")
def copy_quote(quote_id: uuid.UUID, body: CopyIn, ctx: Ctx = Depends(require("quotes.write"))):
    version = life.copy_quote(ctx, quote_id, body.model_dump(exclude_unset=True))
    return {"data": current_view(ctx, version.id)}


@router.post("/quotes/{quote_id}/status", response_model=One[QuoteRow], summary="Cambiar el estado comercial",
             description="Al aceptar, la oferta queda vinculada a la versión exacta aceptada.")
def set_status(quote_id: uuid.UUID, body: StatusIn, ctx: Ctx = Depends(require("crm.write"))):
    life.change_status(ctx, quote_id, body.status, body.note, body.version_id, body.lost_reason)
    return {"data": _quote_row(ctx, ctx.db.execute(_quote_query().where(QuoteHeader.id == quote_id)).first())}


class ConvertIn(Schema):
    name: str | None = Field(None, max_length=200)


class ConvertOut(Schema):
    project_id: uuid.UUID
    code: str
    name: str


@router.post("/quotes/{quote_id}/convert-to-project", response_model=One[ConvertOut],
             summary="Convertir una oferta aceptada en obra")
def convert(quote_id: uuid.UUID, body: ConvertIn, ctx: Ctx = Depends(require("crm.write", "projects.write"))):
    project = life.convert_to_project(ctx, quote_id, body.model_dump())
    return {"data": {"project_id": project.id, "code": project.code, "name": project.name}}


# ------------------------------------------------------------------ versiones (editor)
def _mutate(ctx: Ctx, version_id: uuid.UUID, lock: int | None, fn) -> dict:
    version = edit.locked_version(ctx, version_id, lock)
    fn(version)
    life.recalc(ctx, version_id)
    return {"data": current_view(ctx, version_id)}


@router.get("/quote-versions/{version_id}", response_model=State, summary="Estado completo de una versión",
            description="Incluye capítulos, partidas, totales y avisos. Costes y márgenes solo con costs.view.")
def get_version(version_id: uuid.UUID, ctx: Ctx = Depends(require("quotes.read"))):
    return {"data": current_view(ctx, version_id)}


@router.patch("/quote-versions/{version_id}", response_model=State, summary="Editar condiciones de la versión",
              description="Si cambia el contexto de obra (superficie, plantas, dificultad, provincia o fecha de "
                          "precios) se vuelven a resolver tarifas y coeficientes.")
def patch_version(version_id: uuid.UUID, body: VersionPatch, lock: int | None = Depends(if_match),
                  ctx: Ctx = Depends(require("quotes.write"))):
    data = {k: v for k, v in body.model_dump(exclude_unset=True).items() if v is not None or k in NULLABLE_VERSION}
    return _mutate(ctx, version_id, lock, lambda v: edit.patch_version(ctx, v, data))


@router.post("/quote-versions/{version_id}/chapters", response_model=State, status_code=201, summary="Añadir capítulo")
def add_chapter(version_id: uuid.UUID, body: ChapterIn, lock: int | None = Depends(if_match),
                ctx: Ctx = Depends(require("quotes.write"))):
    return _mutate(ctx, version_id, lock, lambda v: edit.add_chapter(ctx, v, body.name, body.code))


@router.patch("/quote-versions/{version_id}/chapters/{chapter_id}", response_model=State, summary="Renombrar capítulo")
def patch_chapter(version_id: uuid.UUID, chapter_id: uuid.UUID, body: ChapterIn, lock: int | None = Depends(if_match),
                  ctx: Ctx = Depends(require("quotes.write"))):
    def run(v):
        chapter = edit.get_chapter(ctx, v, chapter_id)
        chapter.name = body.name
        if body.code is not None:
            chapter.code = body.code
    return _mutate(ctx, version_id, lock, run)


@router.delete("/quote-versions/{version_id}/chapters/{chapter_id}", response_model=State,
               summary="Eliminar capítulo y sus partidas")
def delete_chapter(version_id: uuid.UUID, chapter_id: uuid.UUID, lock: int | None = Depends(if_match),
                   ctx: Ctx = Depends(require("quotes.write"))):
    return _mutate(ctx, version_id, lock, lambda v: ctx.db.delete(edit.get_chapter(ctx, v, chapter_id)))


@router.post("/quote-versions/{version_id}/items", response_model=State, status_code=201, summary="Añadir partida",
             description="De catálogo (precio por tarifa y descomposición estándar) o personalizada.")
def add_item(version_id: uuid.UUID, body: NewItem, lock: int | None = Depends(if_match),
             ctx: Ctx = Depends(require("quotes.write"))):
    def run(v):
        data = body.model_dump()
        if not data["chapter_id"] and data.get("chapter_name"):
            existing = ctx.db.execute(select(QuoteChapter).where(
                QuoteChapter.version_id == v.id, QuoteChapter.name == data["chapter_name"])).scalar_one_or_none()
            data["chapter_id"] = (existing or edit.add_chapter(ctx, v, data["chapter_name"])).id
        edit.add_item(ctx, v, data)
    return _mutate(ctx, version_id, lock, run)


def _item_data(body: ItemPatch) -> dict:
    data = {k: v for k, v in body.model_dump(exclude_unset=True).items() if v is not None or k in NULLABLE_ITEM}
    for flag in ("restore_tariff", "reset_factors", "confirm_price"):
        if not data.get(flag):
            data.pop(flag, None)
    return data


@router.patch("/quote-versions/{version_id}/items/{item_id}", response_model=State, summary="Editar partida")
def patch_item(version_id: uuid.UUID, item_id: uuid.UUID, body: ItemPatch, lock: int | None = Depends(if_match),
               ctx: Ctx = Depends(require("quotes.write"))):
    data = _item_data(body)
    return _mutate(ctx, version_id, lock, lambda v: edit.patch_item(ctx, v, edit.get_item(ctx, v, item_id), data))


@router.delete("/quote-versions/{version_id}/items/{item_id}", response_model=State, summary="Eliminar partida")
def delete_item(version_id: uuid.UUID, item_id: uuid.UUID, lock: int | None = Depends(if_match),
                ctx: Ctx = Depends(require("quotes.write"))):
    return _mutate(ctx, version_id, lock, lambda v: ctx.db.delete(edit.get_item(ctx, v, item_id)))


@router.post("/quote-versions/{version_id}/items/{item_id}/duplicate", response_model=State, status_code=201,
             summary="Duplicar partida")
def duplicate_item(version_id: uuid.UUID, item_id: uuid.UUID, lock: int | None = Depends(if_match),
                   ctx: Ctx = Depends(require("quotes.write"))):
    return _mutate(ctx, version_id, lock, lambda v: edit.duplicate_item(ctx, v, edit.get_item(ctx, v, item_id)))


@router.put("/quote-versions/{version_id}/items/{item_id}/resources", response_model=State,
            summary="Sustituir la descomposición en recursos de una partida")
def set_resources(version_id: uuid.UUID, item_id: uuid.UUID, body: list[ResourceLine],
                  lock: int | None = Depends(if_match), ctx: Ctx = Depends(require("quotes.write", "costs.view"))):
    lines = [line.model_dump() for line in body]
    return _mutate(ctx, version_id, lock,
                   lambda v: edit.set_item_resources(ctx, v, edit.get_item(ctx, v, item_id), lines))


@router.put("/quote-versions/{version_id}/materials", response_model=State,
            summary="Configuración global de responsables de materiales y medios")
def set_global_materials(version_id: uuid.UUID, body: AssignmentsIn, lock: int | None = Depends(if_match),
                         ctx: Ctx = Depends(require("quotes.write"))):
    return _mutate(ctx, version_id, lock, lambda v: edit.set_assignments(ctx, v, None, body.assignments))


@router.put("/quote-versions/{version_id}/items/{item_id}/materials", response_model=State,
            summary="Excepciones de responsables para una partida (prevalecen sobre la configuración global)")
def set_item_materials(version_id: uuid.UUID, item_id: uuid.UUID, body: AssignmentsIn,
                       lock: int | None = Depends(if_match), ctx: Ctx = Depends(require("quotes.write"))):
    return _mutate(ctx, version_id, lock,
                   lambda v: edit.set_assignments(ctx, v, edit.get_item(ctx, v, item_id), body.assignments))


@router.post("/quote-versions/{version_id}/items/bulk", response_model=State, summary="Edición en bloque de partidas")
def bulk(version_id: uuid.UUID, body: BulkIn, lock: int | None = Depends(if_match),
         ctx: Ctx = Depends(require("quotes.write"))):
    def run(v):
        items = [edit.get_item(ctx, v, iid) for iid in body.item_ids]
        if body.action == "delete":
            for item in items:
                ctx.db.delete(item)
        elif body.action == "duplicate":
            for item in items:
                edit.duplicate_item(ctx, v, item)
        elif body.action == "materials":
            if body.assignments is None:
                raise Unprocessable("Indique las asignaciones")
            if any(t.startswith("resource:") for t in body.assignments):
                raise Unprocessable("En bloque solo se admiten asignaciones «*» o por tipo de recurso")
            for item in items:
                edit.set_assignments(ctx, v, item, body.assignments)
        else:
            if body.patch is None:
                raise Unprocessable("Indique los cambios a aplicar")
            data = _item_data(body.patch)
            for item in items:
                edit.patch_item(ctx, v, item, dict(data))
    return _mutate(ctx, version_id, lock, run)


@router.post("/quote-versions/{version_id}/reorder", response_model=State, summary="Reordenar capítulos y partidas")
def reorder(version_id: uuid.UUID, body: ReorderIn, lock: int | None = Depends(if_match),
            ctx: Ctx = Depends(require("quotes.write"))):
    return _mutate(ctx, version_id, lock, lambda v: edit.reorder(ctx, v, body.chapters, body.items))


@router.post("/quote-versions/{version_id}/reprice", response_model=State,
             summary="Volver a aplicar tarifas y coeficientes vigentes")
def reprice(version_id: uuid.UUID, lock: int | None = Depends(if_match), ctx: Ctx = Depends(require("quotes.write"))):
    return _mutate(ctx, version_id, lock, lambda v: edit.reprice_version(ctx, v))


IMPORT_COLUMNS = {
    "chapter": ("capitulo", "chapter"), "code": ("codigo", "ref", "referencia", "partida"),
    "description": ("descripcion", "concepto", "resumen", "texto"), "unit": ("unidad", "ud", "um"),
    "quantity": ("cantidad", "medicion", "cant"), "price": ("precio", "precio unitario", "pu"),
}


@router.post("/quote-versions/{version_id}/import", response_model=One[dict[str, Any]],
             summary="Importar mediciones desde Excel/CSV",
             description="Columnas reconocidas: capítulo, código, descripción, unidad, cantidad, precio. Si el código "
                         "coincide con el catálogo se aplica su tarifa; si no, la partida entra como personalizada.")
def import_items(version_id: uuid.UUID, file: UploadFile = File(...), lock: int | None = Depends(if_match),
                 ctx: Ctx = Depends(require("quotes.write"))):
    columns, rows = parse_table(file.filename or "", file.file.read())
    colmap = {key: next((c for c in columns if norm(c) in names), None) for key, names in IMPORT_COLUMNS.items()}
    if not colmap["quantity"] or not (colmap["code"] or colmap["description"]):
        raise Unprocessable("El archivo necesita al menos las columnas «cantidad» y «código» o «descripción».",
                            code="MAPPING_INCOMPLETE")
    report = {"imported": 0, "skipped": []}

    def run(v):
        catalog = {c.code.upper(): c for c in ctx.db.execute(select(CatalogItem).where(CatalogItem.is_active)).scalars()}
        pctx = edit.pricing_context(ctx, v)
        chapters: dict[str, QuoteChapter] = {
            c.name: c for c in ctx.db.execute(select(QuoteChapter).where(QuoteChapter.version_id == v.id)).scalars()}
        for index, row in enumerate(rows, start=2):
            def get(key: str, row: dict = row) -> str:
                return (row.get(colmap[key], "") if colmap[key] else "").strip()

            try:
                quantity = parse_decimal(get("quantity"))
                if quantity < 0:
                    raise ValueError
            except ValueError:
                report["skipped"].append({"row": index, "reason": "Cantidad no válida"})
                continue
            chapter_name = get("chapter") or "Importado"
            chapter = chapters.get(chapter_name)
            if chapter is None:
                chapter = chapters[chapter_name] = edit.add_chapter(ctx, v, chapter_name)
            cat = catalog.get(get("code").upper()) if get("code") else None
            price = None
            if get("price"):
                try:
                    price = parse_decimal(get("price")).quantize(Decimal("0.000001"))
                except ValueError:
                    report["skipped"].append({"row": index, "reason": "Precio no válido"})
                    continue
            data: dict = {"chapter_id": chapter.id, "quantity": quantity.quantize(Decimal("0.000001"))}
            if cat:
                data.update(catalog_item_id=cat.id, description=get("description") or None)
                if price is not None:
                    data["base_unit_price"] = price
            else:
                unit = UNITS.get(norm(get("unit")))
                if not get("description") or not unit:
                    report["skipped"].append({"row": index, "reason": "Falta descripción o unidad válida"})
                    continue
                data.update(code=get("code")[:40], description=get("description"), unit=unit, base_unit_price=price)
            edit.add_item(ctx, v, data, pctx)
            report["imported"] += 1
        if not report["imported"]:
            raise Unprocessable("No se pudo importar ninguna fila", code="IMPORT_EMPTY", details=report["skipped"][:50])

    out = _mutate(ctx, version_id, lock, run)
    audit(ctx, "import_items", "quote_version", version_id, file.filename, {"imported": report["imported"]})
    return {"data": {"state": out["data"], "report": report}}


# ------------------------------------------------------------------ plantillas
def _template_out(t: QuoteTemplate) -> dict:
    chapters = t.content.get("chapters", [])
    return {"id": t.id, "name": t.name, "description": t.description, "chapters": len(chapters),
            "items": sum(len(c.get("items", [])) for c in chapters), "created_at": t.created_at}


@router.get("/quote-templates", response_model=One[list[TemplateOut]], summary="Plantillas de presupuesto")
def list_templates(ctx: Ctx = Depends(require("quotes.read"))):
    rows = ctx.db.execute(select(QuoteTemplate).order_by(QuoteTemplate.name)).scalars().all()
    return {"data": [_template_out(t) for t in rows]}


@router.post("/quote-versions/{version_id}/templates", response_model=One[TemplateOut], status_code=201,
             summary="Guardar la estructura de la versión como plantilla")
def save_template(version_id: uuid.UUID, body: TemplateIn, ctx: Ctx = Depends(require("quotes.write"))):
    return {"data": _template_out(life.save_template(ctx, version_id, body.name, body.description, body.keep_quantities))}


class ApplyTemplateIn(Schema):
    template_id: uuid.UUID


@router.post("/quote-versions/{version_id}/apply-template", response_model=State, summary="Añadir una plantilla a la versión")
def apply_template(version_id: uuid.UUID, body: ApplyTemplateIn, lock: int | None = Depends(if_match),
                   ctx: Ctx = Depends(require("quotes.write"))):
    return _mutate(ctx, version_id, lock, lambda v: life.apply_template(ctx, v, body.template_id))


@router.delete("/quote-templates/{template_id}", status_code=204, summary="Eliminar plantilla")
def delete_template(template_id: uuid.UUID, ctx: Ctx = Depends(require("quotes.write"))):
    template = get_or_404(ctx, QuoteTemplate, template_id, "Plantilla")
    ctx.db.delete(template)
    audit(ctx, "delete", "quote_template", template.id, template.name)


# ------------------------------------------------------------------ aprobación, emisión y documentos
@router.post("/quote-versions/{version_id}/approve", response_model=State,
             summary="Aprobar descuento o precio bajo mínimo")
def approve(version_id: uuid.UUID, body: ApproveIn, lock: int | None = Depends(if_match),
            ctx: Ctx = Depends(require("quotes.approve"))):
    life.approve_version(ctx, version_id, lock, body.note)
    return {"data": current_view(ctx, version_id)}


@router.post("/quote-versions/{version_id}/issue", response_model=State, summary="Emitir la oferta",
             description="Bloquea la versión, guarda el snapshot completo del cálculo con hash SHA-256 y el PDF. "
                         "Cualquier cambio posterior exige una versión nueva.")
def issue(version_id: uuid.UUID, lock: int | None = Depends(if_match), ctx: Ctx = Depends(require("quotes.issue"))):
    life.issue_version(ctx, version_id, lock)
    return {"data": current_view(ctx, version_id)}


def _snapshot_for(ctx: Ctx, version_id: uuid.UUID) -> tuple[QuoteVersion, dict, bool]:
    version = get_or_404(ctx, QuoteVersion, version_id, "Versión")
    if version.status == "draft":
        return version, life.draft_snapshot(ctx, version.id), True
    return version, {**version.snapshot, "hash_preview": f"SHA-256 {version.snapshot_hash[:16]}"}, False


FormatQ = Query(None, pattern="^(global|detailed)$", description="Formato de oferta; por defecto el de la versión")


@router.get("/quote-versions/{version_id}/preview", summary="Vista previa HTML de la oferta",
            response_class=Response, responses={200: {"content": {"text/html": {}}}})
def preview(version_id: uuid.UUID, format: str | None = FormatQ, ctx: Ctx = Depends(require("quotes.read"))):
    version, snapshot, draft = _snapshot_for(ctx, version_id)
    html = render_offer_html(snapshot, format or version.offer_format, draft)
    return Response(html, media_type="text/html; charset=utf-8", headers={
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:",
        "Cache-Control": "no-store",
    })


@router.get("/quote-versions/{version_id}/pdf", summary="PDF de la oferta", response_class=Response,
            description="Para versiones emitidas devuelve el documento guardado (inmutable). Para borradores "
                        "genera un PDF con marca de agua, sin validez contractual.",
            responses={200: {"content": {"application/pdf": {}}}})
def pdf(version_id: uuid.UUID, format: str | None = FormatQ, ctx: Ctx = Depends(require("quotes.read"))):
    version, snapshot, draft = _snapshot_for(ctx, version_id)
    fmt = format or version.offer_format
    quote = ctx.db.get(QuoteHeader, version.quote_id)
    filename = f"{quote.number}-v{version.version_number}-{'desglosada' if fmt == 'detailed' else 'global'}"
    headers = {"Cache-Control": "no-store"}
    if not draft:
        stored = ctx.db.execute(select(QuoteDocument).where(
            QuoteDocument.version_id == version.id, QuoteDocument.kind == f"offer_{fmt}")).scalar_one_or_none()
        if stored:
            headers.update({"Content-Disposition": f'attachment; filename="{stored.filename}"',
                            "X-Document-SHA256": stored.sha256})
            return Response(stored.content, media_type="application/pdf", headers=headers)
    content = render_offer_pdf(snapshot, fmt, draft)
    headers["Content-Disposition"] = f'attachment; filename="{filename}{"-BORRADOR" if draft else ""}.pdf"'
    return Response(content, media_type="application/pdf", headers=headers)


@router.get("/quote-documents/{document_id}", summary="Descargar un documento emitido", response_class=Response,
            responses={200: {"content": {"application/pdf": {}}}})
def download_document(document_id: uuid.UUID, ctx: Ctx = Depends(require("quotes.read"))):
    doc = get_or_404(ctx, QuoteDocument, document_id, "Documento")
    return Response(doc.content, media_type="application/pdf", headers={
        "Content-Disposition": f'attachment; filename="{doc.filename}"', "X-Document-SHA256": doc.sha256,
        "Cache-Control": "no-store",
    })
