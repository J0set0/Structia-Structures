from __future__ import annotations

import uuid
from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Literal

from fastapi import APIRouter, Depends, Query
from pydantic import Field, model_validator
from sqlalchemy import and_, func, or_, select

from app.core.audit import audit
from app.core.deps import Ctx, require
from app.core.errors import Conflict, Unprocessable
from app.core.pagination import One, Page, PageParams, Schema, apply_search, paginate
from app.domain.calculator import adjusted_unit_price
from app.models import CatalogItem, Client, PriceTariff, Project, QuoteItem, TariffRule
from app.services.pricing import PricingContext, resolve_pricing

from .common import create, get_or_404, patch

router = APIRouter(tags=["Tarifas"])

Scope = Literal["general", "province", "client", "project"]
FactorTypeT = Literal["volume", "floors", "difficulty", "location"]


class TariffIn(Schema):
    catalog_item_id: uuid.UUID
    name: str | None = Field(None, max_length=200)
    scope: Scope = "general"
    province: str | None = Field(None, max_length=80)
    client_id: uuid.UUID | None = None
    project_id: uuid.UUID | None = None
    base_price: Decimal = Field(ge=0, max_digits=18, decimal_places=6)
    estimated_cost: Decimal | None = Field(None, ge=0, max_digits=18, decimal_places=6)
    valid_from: date
    valid_to: date | None = None
    pending_validation: bool = True
    notes: str | None = None

    @model_validator(mode="after")
    def _scope_targets(self):
        if self.scope == "general":
            self.province = self.client_id = self.project_id = None
        elif self.scope == "province":
            if not self.province:
                raise ValueError("Indique la provincia de la tarifa")
            self.client_id = self.project_id = None
        elif self.scope == "client":
            if not self.client_id:
                raise ValueError("Indique el cliente de la tarifa")
            self.project_id = self.province = None
        elif self.scope == "project":
            if not self.project_id:
                raise ValueError("Indique la obra de la tarifa")
            self.province = None
        if self.valid_to and self.valid_to < self.valid_from:
            raise ValueError("La fecha de fin de vigencia no puede ser anterior al inicio")
        return self


class TariffPatch(Schema):
    name: str | None = Field(None, max_length=200)
    base_price: Decimal | None = Field(None, ge=0, max_digits=18, decimal_places=6)
    estimated_cost: Decimal | None = Field(None, ge=0, max_digits=18, decimal_places=6)
    valid_to: date | None = None
    pending_validation: bool | None = None
    notes: str | None = None


class TariffRevise(Schema):
    base_price: Decimal = Field(ge=0, max_digits=18, decimal_places=6)
    estimated_cost: Decimal | None = Field(None, ge=0, max_digits=18, decimal_places=6)
    valid_from: date
    notes: str | None = None
    pending_validation: bool = True


class TariffOut(Schema):
    id: uuid.UUID
    catalog_item_id: uuid.UUID
    catalog_code: str | None = None
    catalog_name: str | None = None
    unit: str | None = None
    name: str
    scope: Scope
    province: str | None
    client_id: uuid.UUID | None
    client_name: str | None = None
    project_id: uuid.UUID | None
    project_name: str | None = None
    base_price: Decimal
    estimated_cost: Decimal | None = Field(None, description="Solo con permiso costs.view")
    valid_from: date
    valid_to: date | None
    validity: Literal["vigente", "caducada", "futura"]
    superseded_by_id: uuid.UUID | None
    pending_validation: bool
    notes: str | None
    is_demo: bool
    created_at: datetime


class RuleIn(Schema):
    tariff_id: uuid.UUID | None = None
    factor_type: FactorTypeT
    label: str = Field("", max_length=160)
    min_value: Decimal | None = Field(None, ge=0)
    max_value: Decimal | None = Field(None, ge=0)
    match_value: str | None = Field(None, max_length=80)
    factor: Decimal = Field(gt=0, le=10, max_digits=10, decimal_places=6)
    pending_validation: bool = True
    is_active: bool = True

    @model_validator(mode="after")
    def _condition(self):
        if self.factor_type in ("volume", "floors"):
            self.match_value = None
            if self.min_value is None and self.max_value is None:
                raise ValueError("Indique al menos un límite del tramo")
            if self.min_value is not None and self.max_value is not None and self.max_value <= self.min_value:
                raise ValueError("El límite superior debe ser mayor que el inferior")
        else:
            self.min_value = self.max_value = None
            if not self.match_value:
                raise ValueError("Indique el valor al que se aplica el coeficiente")
        return self


class RuleOut(RuleIn):
    id: uuid.UUID
    is_demo: bool


class ResolveOut(Schema):
    status: Literal["ok", "expired", "missing"]
    tariff: TariffOut | None
    warnings: list[str]
    factor_volume: Decimal
    factor_floors: Decimal
    factor_difficulty: Decimal
    factor_location: Decimal
    adjusted_unit_price: Decimal | None


def _validity(t: PriceTariff, today: date) -> str:
    if t.valid_from > today:
        return "futura"
    if t.valid_to and t.valid_to < today:
        return "caducada"
    return "vigente"


def _out(ctx: Ctx, t: PriceTariff, item: CatalogItem | None = None, client_name=None, project_name=None) -> dict:
    data = {c.key: getattr(t, c.key) for c in PriceTariff.__table__.columns}
    if not ctx.can("costs.view"):
        data["estimated_cost"] = None
    data.update(
        validity=_validity(t, date.today()), client_name=client_name, project_name=project_name,
        catalog_code=item.code if item else None, catalog_name=item.name if item else None,
        unit=item.unit if item else None,
    )
    return data


def _same_key(t: PriceTariff):
    return and_(
        PriceTariff.catalog_item_id == t.catalog_item_id, PriceTariff.scope == t.scope,
        PriceTariff.client_id.is_not_distinct_from(t.client_id),
        PriceTariff.project_id.is_not_distinct_from(t.project_id),
        func.lower(func.coalesce(PriceTariff.province, "")) == (t.province or "").lower(),
    )


def insert_tariff(ctx: Ctx, data: dict) -> PriceTariff:
    """Inserta una tarifa conservando el historial: cierra la vigencia anterior del mismo ámbito
    en lugar de sobrescribirla. Rechaza solapes que no pueda resolver."""
    db = ctx.db
    new = PriceTariff(company_id=ctx.company_id, **data)
    new_end = new.valid_to or date.max
    siblings = db.execute(select(PriceTariff).where(_same_key(new)).with_for_update()).scalars().all()
    to_close: list[PriceTariff] = []
    for old in siblings:
        old_end = old.valid_to or date.max
        if old_end < new.valid_from or old.valid_from > new_end:
            continue  # sin solape
        if old.valid_from < new.valid_from and new.valid_to is None or (old.valid_from < new.valid_from and old_end <= new_end):
            to_close.append(old)
        else:
            raise Conflict(
                f"Ya existe una tarifa para ese ámbito que se solapa ({old.valid_from:%d/%m/%Y} – "
                f"{old.valid_to:%d/%m/%Y})." if old.valid_to else
                f"Ya existe una tarifa para ese ámbito vigente desde {old.valid_from:%d/%m/%Y}. "
                "La nueva vigencia debe empezar después.",
                code="TARIFF_OVERLAP",
            )
    db.add(new)
    db.flush()
    for old in to_close:
        old.valid_to = new.valid_from - timedelta(days=1)
        old.superseded_by_id = new.id
        audit(ctx, "close_validity", "tariff", old.id, old.name, {"valid_to": [None, old.valid_to.isoformat()]})
    audit(ctx, "create", "tariff", new.id, new.name, {"base_price": [None, str(new.base_price)]})
    db.flush()
    db.refresh(new)
    return new


@router.get("/tariffs", response_model=Page[TariffOut], summary="Listar tarifas con su vigencia")
def list_tariffs(
    params: PageParams = Depends(), ctx: Ctx = Depends(require("tariffs.read")),
    catalog_item_id: uuid.UUID | None = None, scope: Scope | None = None, client_id: uuid.UUID | None = None,
    project_id: uuid.UUID | None = None, validity: Literal["vigente", "caducada", "futura"] | None = None,
    pending_validation: bool | None = None,
):
    today = date.today()
    stmt = (select(PriceTariff, CatalogItem, Client.name, Project.name)
            .join(CatalogItem, CatalogItem.id == PriceTariff.catalog_item_id)
            .outerjoin(Client, Client.id == PriceTariff.client_id)
            .outerjoin(Project, Project.id == PriceTariff.project_id))
    stmt = apply_search(stmt, params.q, [PriceTariff.name, CatalogItem.name, CatalogItem.code, Client.name, PriceTariff.province])
    if catalog_item_id:
        stmt = stmt.where(PriceTariff.catalog_item_id == catalog_item_id)
    if scope:
        stmt = stmt.where(PriceTariff.scope == scope)
    if client_id:
        stmt = stmt.where(PriceTariff.client_id == client_id)
    if project_id:
        stmt = stmt.where(PriceTariff.project_id == project_id)
    if pending_validation is not None:
        stmt = stmt.where(PriceTariff.pending_validation == pending_validation)
    if validity == "vigente":
        stmt = stmt.where(PriceTariff.valid_from <= today, or_(PriceTariff.valid_to.is_(None), PriceTariff.valid_to >= today))
    elif validity == "caducada":
        stmt = stmt.where(PriceTariff.valid_to < today)
    elif validity == "futura":
        stmt = stmt.where(PriceTariff.valid_from > today)
    rows, meta = paginate(ctx.db, stmt, params, {
        "code": CatalogItem.code, "name": PriceTariff.name, "scope": PriceTariff.scope,
        "base_price": PriceTariff.base_price, "valid_from": PriceTariff.valid_from, "valid_to": PriceTariff.valid_to,
    }, "code", scalars=False)
    return {"data": [_out(ctx, t, item, cn, pn) for t, item, cn, pn in rows], "meta": meta}


def _prepare(ctx: Ctx, data: dict) -> tuple[dict, CatalogItem]:
    item = get_or_404(ctx, CatalogItem, data["catalog_item_id"], "Partida")
    if data.get("client_id"):
        get_or_404(ctx, Client, data["client_id"], "Cliente")
    if data.get("project_id"):
        project = get_or_404(ctx, Project, data["project_id"], "Obra")
        data["client_id"] = None if data["scope"] == "project" else data.get("client_id")
        _ = project
    if data.get("estimated_cost") is not None and not ctx.can("costs.view"):
        raise Unprocessable("No tiene permiso para informar costes", code="FORBIDDEN_FIELD")
    data["name"] = (data.get("name") or "").strip() or f"{item.name} · {data['scope']}"
    return data, item


@router.post("/tariffs", response_model=One[TariffOut], status_code=201, summary="Crear tarifa (nueva vigencia)",
             description="Si existe una tarifa abierta del mismo ámbito, se cierra su vigencia el día anterior. "
                         "Nunca se sobrescribe el precio histórico.")
def create_tariff(body: TariffIn, ctx: Ctx = Depends(require("tariffs.write"))):
    data, item = _prepare(ctx, body.model_dump())
    return {"data": _out(ctx, insert_tariff(ctx, data), item)}


@router.get("/tariffs/resolve", response_model=One[ResolveOut], summary="Resolver la tarifa aplicable",
            description="Aplica la jerarquía obra > cliente > provincia > general y los coeficientes configurados.")
def resolve(
    catalog_item_id: uuid.UUID, ctx: Ctx = Depends(require("tariffs.read")),
    on_date: date | None = None, client_id: uuid.UUID | None = None, project_id: uuid.UUID | None = None,
    province: str | None = Query(None, max_length=80), surface_m2: Decimal | None = Query(None, ge=0),
    floors: int | None = Query(None, ge=0), difficulty: str | None = Query(None, max_length=20),
):
    item = get_or_404(ctx, CatalogItem, catalog_item_id, "Partida")
    resolution, factors = resolve_pricing(ctx.db, item.id, PricingContext(
        on_date=on_date or date.today(), client_id=client_id, project_id=project_id, province=province,
        surface_m2=surface_m2, floors=floors, difficulty=difficulty,
    ))
    tariff = ctx.db.get(PriceTariff, uuid.UUID(resolution.tariff.id)) if resolution.tariff else None
    return {"data": {
        "status": resolution.status, "tariff": _out(ctx, tariff, item) if tariff else None,
        "warnings": resolution.warnings, "factor_volume": factors.volume, "factor_floors": factors.floors,
        "factor_difficulty": factors.difficulty, "factor_location": factors.location,
        "adjusted_unit_price": adjusted_unit_price(tariff.base_price, factors) if tariff else None,
    }}


@router.get("/tariffs/{tariff_id}", response_model=One[TariffOut], summary="Detalle de tarifa")
def get_tariff(tariff_id: uuid.UUID, ctx: Ctx = Depends(require("tariffs.read"))):
    t = get_or_404(ctx, PriceTariff, tariff_id, "Tarifa")
    return {"data": _out(ctx, t, ctx.db.get(CatalogItem, t.catalog_item_id))}


def _in_use(ctx: Ctx, tariff_id: uuid.UUID) -> bool:
    return bool(ctx.db.execute(select(func.count()).select_from(QuoteItem).where(QuoteItem.tariff_id == tariff_id)).scalar_one())


@router.patch("/tariffs/{tariff_id}", response_model=One[TariffOut], summary="Editar tarifa",
              description="El precio solo puede corregirse si ningún presupuesto usa la tarifa; "
                          "en otro caso debe crearse una nueva vigencia con /revise.")
def update_tariff(tariff_id: uuid.UUID, body: TariffPatch, ctx: Ctx = Depends(require("tariffs.write"))):
    t = get_or_404(ctx, PriceTariff, tariff_id, "Tarifa")
    data = body.model_dump(exclude_unset=True)
    for key in ("name", "base_price", "pending_validation"):
        if key in data and data[key] is None:
            data.pop(key)
    price_change = ("base_price" in data and data["base_price"] != t.base_price) or (
        "estimated_cost" in data and data["estimated_cost"] != t.estimated_cost)
    if "estimated_cost" in data and not ctx.can("costs.view"):
        raise Unprocessable("No tiene permiso para informar costes", code="FORBIDDEN_FIELD")
    if price_change and (_in_use(ctx, t.id) or t.superseded_by_id):
        raise Conflict("La tarifa ya se ha usado en presupuestos: cree una nueva vigencia en lugar de modificarla.",
                       code="TARIFF_IN_USE")
    if data.get("valid_to") and data["valid_to"] < t.valid_from:
        raise Unprocessable("La fecha de fin de vigencia no puede ser anterior al inicio")
    patch(ctx, t, data, "tariff")
    return {"data": _out(ctx, t, ctx.db.get(CatalogItem, t.catalog_item_id))}


@router.post("/tariffs/{tariff_id}/revise", response_model=One[TariffOut], status_code=201,
             summary="Nueva vigencia de precio a partir de una tarifa existente")
def revise_tariff(tariff_id: uuid.UUID, body: TariffRevise, ctx: Ctx = Depends(require("tariffs.write"))):
    old = get_or_404(ctx, PriceTariff, tariff_id, "Tarifa")
    if body.valid_from <= old.valid_from:
        raise Unprocessable("La nueva vigencia debe empezar después de la actual")
    if body.estimated_cost is not None and not ctx.can("costs.view"):
        raise Unprocessable("No tiene permiso para informar costes", code="FORBIDDEN_FIELD")
    new = insert_tariff(ctx, {
        "catalog_item_id": old.catalog_item_id, "name": old.name, "scope": old.scope, "province": old.province,
        "client_id": old.client_id, "project_id": old.project_id, "base_price": body.base_price,
        "estimated_cost": body.estimated_cost if body.estimated_cost is not None else old.estimated_cost,
        "valid_from": body.valid_from, "valid_to": None, "pending_validation": body.pending_validation,
        "notes": body.notes,
    })
    return {"data": _out(ctx, new, ctx.db.get(CatalogItem, new.catalog_item_id))}


@router.delete("/tariffs/{tariff_id}", status_code=204, summary="Eliminar tarifa no utilizada")
def delete_tariff(tariff_id: uuid.UUID, ctx: Ctx = Depends(require("tariffs.write"))):
    t = get_or_404(ctx, PriceTariff, tariff_id, "Tarifa")
    if _in_use(ctx, t.id):
        raise Conflict("La tarifa se ha usado en presupuestos y forma parte del historial: no puede eliminarse. "
                       "Puede cerrar su vigencia.", code="TARIFF_IN_USE")
    for prev in ctx.db.execute(select(PriceTariff).where(PriceTariff.superseded_by_id == t.id)).scalars():
        prev.superseded_by_id = None
    ctx.db.flush()
    ctx.db.delete(t)
    audit(ctx, "delete", "tariff", t.id, t.name)


# ------------------------------------------------------------------ coeficientes
@router.get("/tariff-rules", response_model=One[list[RuleOut]], summary="Coeficientes de ajuste")
def list_rules(ctx: Ctx = Depends(require("tariffs.read")), tariff_id: uuid.UUID | None = None,
               only_global: bool = False):
    stmt = select(TariffRule).order_by(TariffRule.factor_type, TariffRule.min_value.nulls_first(), TariffRule.match_value)
    if tariff_id:
        stmt = stmt.where(TariffRule.tariff_id == tariff_id)
    elif only_global:
        stmt = stmt.where(TariffRule.tariff_id.is_(None))
    return {"data": ctx.db.execute(stmt).scalars().all()}


def _check_rule_overlap(ctx: Ctx, data: dict, exclude: uuid.UUID | None = None) -> None:
    stmt = select(TariffRule).where(
        TariffRule.factor_type == data["factor_type"], TariffRule.is_active,
        TariffRule.tariff_id.is_not_distinct_from(data.get("tariff_id")),
    )
    if exclude:
        stmt = stmt.where(TariffRule.id != exclude)
    if not data.get("is_active", True):
        return
    for other in ctx.db.execute(stmt).scalars():
        if data["factor_type"] in ("volume", "floors"):
            lo1, hi1 = data.get("min_value") or Decimal(0), data.get("max_value")
            lo2, hi2 = other.min_value or Decimal(0), other.max_value
            if (hi2 is None or lo1 < hi2) and (hi1 is None or lo2 < hi1):
                raise Conflict("El tramo se solapa con otro coeficiente existente", code="RULE_OVERLAP")
        elif (other.match_value or "").strip().casefold() == (data.get("match_value") or "").strip().casefold():
            raise Conflict("Ya existe un coeficiente para ese valor", code="RULE_OVERLAP")


@router.post("/tariff-rules", response_model=One[RuleOut], status_code=201, summary="Crear coeficiente")
def create_rule(body: RuleIn, ctx: Ctx = Depends(require("tariffs.write"))):
    data = body.model_dump()
    if data["tariff_id"]:
        get_or_404(ctx, PriceTariff, data["tariff_id"], "Tarifa")
    _check_rule_overlap(ctx, data)
    return {"data": create(ctx, TariffRule, data, "tariff_rule", "label")}


@router.patch("/tariff-rules/{rule_id}", response_model=One[RuleOut], summary="Editar coeficiente",
              description="Los presupuestos ya calculados conservan el factor que tenían: no se recalculan solos.")
def update_rule(rule_id: uuid.UUID, body: RuleIn, ctx: Ctx = Depends(require("tariffs.write"))):
    rule = get_or_404(ctx, TariffRule, rule_id, "Coeficiente")
    data = body.model_dump()
    if data["tariff_id"]:
        get_or_404(ctx, PriceTariff, data["tariff_id"], "Tarifa")
    _check_rule_overlap(ctx, data, exclude=rule.id)
    return {"data": patch(ctx, rule, data, "tariff_rule", "label")}


@router.delete("/tariff-rules/{rule_id}", status_code=204, summary="Eliminar coeficiente")
def delete_rule(rule_id: uuid.UUID, ctx: Ctx = Depends(require("tariffs.write"))):
    rule = get_or_404(ctx, TariffRule, rule_id, "Coeficiente")
    ctx.db.delete(rule)
    audit(ctx, "delete", "tariff_rule", rule.id, rule.label)
