from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal

from fastapi import APIRouter, Depends
from pydantic import Field
from sqlalchemy import delete, func, select

from app.core.audit import audit
from app.core.deps import Ctx, require
from app.core.errors import Unprocessable
from app.core.pagination import One, Page, PageParams, Schema, apply_search, paginate
from app.domain.money import money
from app.models import (
    CatalogItem,
    CatalogItemResource,
    PriceTariff,
    QuoteItem,
    Resource,
)

from .common import create, get_or_404, patch
from .resources import UnitT

router = APIRouter(prefix="/catalog", tags=["Catálogo de partidas"])

# Categorías estándar de estructuras de hormigón (el campo admite otras).
CATEGORIES = [
    "Estructura completa", "Cimentaciones", "Zapatas", "Vigas riostras", "Pilares", "Muros", "Vigas", "Losas",
    "Forjados unidireccionales", "Forjados reticulares", "Escaleras", "Rampas", "Encofrado", "Desencofrado",
    "Ferralla", "Hormigonado", "Maquinaria", "Medios auxiliares",
]


class CatalogIn(Schema):
    code: str = Field(min_length=1, max_length=40)
    category: str = Field(min_length=1, max_length=60)
    name: str = Field(min_length=1, max_length=200)
    description: str | None = None
    unit: UnitT
    covers_codes: list[str] = Field(default_factory=list, max_length=100)
    is_subcontract: bool = False
    is_active: bool = True


class CatalogPatch(Schema):
    code: str | None = Field(None, min_length=1, max_length=40)
    category: str | None = Field(None, min_length=1, max_length=60)
    name: str | None = Field(None, min_length=1, max_length=200)
    description: str | None = None
    unit: UnitT | None = None
    covers_codes: list[str] | None = None
    is_subcontract: bool | None = None
    is_active: bool | None = None


class CatalogOut(CatalogIn):
    id: uuid.UUID
    is_demo: bool
    resources_count: int = 0
    unit_cost: Decimal | None = Field(None, description="Coste unitario de la descomposición (requiere costs.view)")
    created_at: datetime
    updated_at: datetime


class DecompositionLineIn(Schema):
    resource_id: uuid.UUID
    quantity_per_unit: Decimal = Field(ge=0, max_digits=18, decimal_places=6)


class DecompositionLineOut(Schema):
    resource_id: uuid.UUID
    code: str
    name: str
    type: str
    unit: str
    quantity_per_unit: Decimal
    unit_cost: Decimal | None = None
    amount: Decimal | None = None


class CatalogDetail(CatalogOut):
    resources: list[DecompositionLineOut]


def _decomposition(ctx: Ctx, item_id: uuid.UUID) -> list[dict]:
    show_costs = ctx.can("costs.view")
    rows = ctx.db.execute(
        select(CatalogItemResource, Resource).join(Resource, Resource.id == CatalogItemResource.resource_id)
        .where(CatalogItemResource.catalog_item_id == item_id).order_by(Resource.type, Resource.name)
    ).all()
    return [{
        "resource_id": r.id, "code": r.code, "name": r.name, "type": r.type, "unit": r.unit,
        "quantity_per_unit": line.quantity_per_unit,
        "unit_cost": r.unit_cost if show_costs else None,
        "amount": money(line.quantity_per_unit * r.unit_cost) if show_costs else None,
    } for line, r in rows]


def _stats(ctx: Ctx, ids: list[uuid.UUID]) -> dict[uuid.UUID, tuple[int, Decimal]]:
    if not ids:
        return {}
    rows = ctx.db.execute(
        select(CatalogItemResource.catalog_item_id, func.count(),
               func.coalesce(func.sum(CatalogItemResource.quantity_per_unit * Resource.unit_cost), 0))
        .join(Resource, Resource.id == CatalogItemResource.resource_id)
        .where(CatalogItemResource.catalog_item_id.in_(ids)).group_by(CatalogItemResource.catalog_item_id)
    ).all()
    return {r[0]: (r[1], r[2]) for r in rows}


def _out(ctx: Ctx, item: CatalogItem, stats: dict) -> dict:
    count, cost = stats.get(item.id, (0, None))
    data = {c.key: getattr(item, c.key) for c in CatalogItem.__table__.columns}
    data["resources_count"] = count
    data["unit_cost"] = money(cost) if (ctx.can("costs.view") and count) else None
    return data


@router.get("/categories", response_model=One[list[str]], summary="Categorías de partidas")
def categories(ctx: Ctx = Depends(require("catalog.read"))):
    used = ctx.db.execute(select(CatalogItem.category).distinct()).scalars().all()
    return {"data": CATEGORIES + sorted(set(used) - set(CATEGORIES))}


@router.get("", response_model=Page[CatalogOut], summary="Listar partidas del catálogo")
def list_catalog(
    params: PageParams = Depends(), ctx: Ctx = Depends(require("catalog.read")),
    category: str | None = None, is_active: bool | None = None,
):
    stmt = apply_search(select(CatalogItem), params.q, [CatalogItem.name, CatalogItem.code, CatalogItem.category])
    if category:
        stmt = stmt.where(CatalogItem.category == category)
    if is_active is not None:
        stmt = stmt.where(CatalogItem.is_active == is_active)
    rows, meta = paginate(ctx.db, stmt, params, {
        "code": CatalogItem.code, "name": CatalogItem.name, "category": CatalogItem.category,
        "updated_at": CatalogItem.updated_at,
    }, "code")
    stats = _stats(ctx, [r.id for r in rows])
    return {"data": [_out(ctx, r, stats) for r in rows], "meta": meta}


@router.post("", response_model=One[CatalogOut], status_code=201, summary="Crear partida de catálogo")
def create_item(body: CatalogIn, ctx: Ctx = Depends(require("catalog.write"))):
    item = create(ctx, CatalogItem, body.model_dump(), "catalog_item")
    return {"data": _out(ctx, item, {})}


@router.get("/{item_id}", response_model=One[CatalogDetail], summary="Detalle de partida con su descomposición")
def get_item(item_id: uuid.UUID, ctx: Ctx = Depends(require("catalog.read"))):
    item = get_or_404(ctx, CatalogItem, item_id, "Partida")
    return {"data": {**_out(ctx, item, _stats(ctx, [item.id])), "resources": _decomposition(ctx, item.id)}}


@router.patch("/{item_id}", response_model=One[CatalogOut], summary="Editar partida de catálogo")
def update_item(item_id: uuid.UUID, body: CatalogPatch, ctx: Ctx = Depends(require("catalog.write"))):
    item = get_or_404(ctx, CatalogItem, item_id, "Partida")
    data = {k: v for k, v in body.model_dump(exclude_unset=True).items() if v is not None or k == "description"}
    patch(ctx, item, data, "catalog_item")
    return {"data": _out(ctx, item, _stats(ctx, [item.id]))}


@router.put("/{item_id}/resources", response_model=One[CatalogDetail], summary="Sustituir la descomposición estándar")
def set_decomposition(item_id: uuid.UUID, body: list[DecompositionLineIn],
                      ctx: Ctx = Depends(require("catalog.write", "resources.read"))):
    item = get_or_404(ctx, CatalogItem, item_id, "Partida")
    ids = [line.resource_id for line in body]
    if len(ids) != len(set(ids)):
        raise Unprocessable("Hay recursos repetidos en la descomposición", code="DUPLICATE_RESOURCE")
    for rid in ids:
        get_or_404(ctx, Resource, rid, "Recurso")
    ctx.db.execute(delete(CatalogItemResource).where(CatalogItemResource.catalog_item_id == item.id))
    for line in body:
        ctx.db.add(CatalogItemResource(company_id=ctx.company_id, catalog_item_id=item.id,
                                       resource_id=line.resource_id, quantity_per_unit=line.quantity_per_unit))
    ctx.db.flush()
    audit(ctx, "update", "catalog_item", item.id, f"Descomposición de {item.code}", {"resources": len(body)})
    return {"data": {**_out(ctx, item, _stats(ctx, [item.id])), "resources": _decomposition(ctx, item.id)}}


@router.delete("/{item_id}", status_code=204, summary="Eliminar partida (o desactivarla si está en uso)")
def delete_item(item_id: uuid.UUID, ctx: Ctx = Depends(require("catalog.write"))):
    item = get_or_404(ctx, CatalogItem, item_id, "Partida")
    used = ctx.db.execute(select(func.count()).select_from(QuoteItem).where(QuoteItem.catalog_item_id == item.id)).scalar_one()
    used += ctx.db.execute(select(func.count()).select_from(PriceTariff).where(PriceTariff.catalog_item_id == item.id)).scalar_one()
    if used:
        item.is_active = False
        audit(ctx, "deactivate", "catalog_item", item.id, item.name)
    else:
        ctx.db.delete(item)
        audit(ctx, "delete", "catalog_item", item.id, item.name)
