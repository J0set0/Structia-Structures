from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import Field
from sqlalchemy import func, select

from app.core.audit import audit
from app.core.deps import Ctx, require
from app.core.pagination import One, Page, PageParams, Schema, apply_search, paginate
from app.models import CatalogItemResource, ItemResource, Resource

from .common import create, get_or_404, patch

router = APIRouter(prefix="/resources", tags=["Recursos"])

ResourceType = Literal["material", "labor", "machinery", "consumable", "transport", "subcontract"]
UnitT = Literal["m2", "m3", "kg", "ml", "ud", "h"]


class ResourceIn(Schema):
    code: str = Field(min_length=1, max_length=40)
    name: str = Field(min_length=1, max_length=200)
    type: ResourceType
    unit: UnitT
    unit_cost: Decimal = Field(ge=0, max_digits=18, decimal_places=6)
    supplier: str | None = Field(None, max_length=200)
    notes: str | None = None
    pending_validation: bool = True
    is_active: bool = True


class ResourcePatch(Schema):
    code: str | None = Field(None, min_length=1, max_length=40)
    name: str | None = Field(None, min_length=1, max_length=200)
    type: ResourceType | None = None
    unit: UnitT | None = None
    unit_cost: Decimal | None = Field(None, ge=0, max_digits=18, decimal_places=6)
    supplier: str | None = Field(None, max_length=200)
    notes: str | None = None
    pending_validation: bool | None = None
    is_active: bool | None = None


class ResourceOut(ResourceIn):
    id: uuid.UUID
    cost_updated_on: date | None
    is_demo: bool
    created_at: datetime
    updated_at: datetime


@router.get("", response_model=Page[ResourceOut], summary="Listar recursos")
def list_resources(
    params: PageParams = Depends(), ctx: Ctx = Depends(require("resources.read")),
    type: ResourceType | None = None, is_active: bool | None = None, pending_validation: bool | None = None,
):
    stmt = apply_search(select(Resource), params.q, [Resource.name, Resource.code, Resource.supplier])
    if type:
        stmt = stmt.where(Resource.type == type)
    if is_active is not None:
        stmt = stmt.where(Resource.is_active == is_active)
    if pending_validation is not None:
        stmt = stmt.where(Resource.pending_validation == pending_validation)
    rows, meta = paginate(ctx.db, stmt, params, {
        "code": Resource.code, "name": Resource.name, "type": Resource.type, "unit_cost": Resource.unit_cost,
        "updated_at": Resource.updated_at,
    }, "code")
    return {"data": rows, "meta": meta}


@router.post("", response_model=One[ResourceOut], status_code=201, summary="Crear recurso")
def create_resource(body: ResourceIn, ctx: Ctx = Depends(require("resources.write"))):
    data = body.model_dump()
    data["cost_updated_on"] = date.today()
    return {"data": create(ctx, Resource, data, "resource")}


@router.get("/{resource_id}", response_model=One[ResourceOut], summary="Detalle de recurso")
def get_resource(resource_id: uuid.UUID, ctx: Ctx = Depends(require("resources.read"))):
    return {"data": get_or_404(ctx, Resource, resource_id, "Recurso")}


@router.patch("/{resource_id}", response_model=One[ResourceOut], summary="Editar recurso",
              description="Cambiar el coste no altera presupuestos existentes: cada partida conserva su copia.")
def update_resource(resource_id: uuid.UUID, body: ResourcePatch, ctx: Ctx = Depends(require("resources.write"))):
    resource = get_or_404(ctx, Resource, resource_id, "Recurso")
    data = {k: v for k, v in body.model_dump(exclude_unset=True).items()
            if v is not None or k in ("supplier", "notes")}
    if "unit_cost" in data and data["unit_cost"] != resource.unit_cost:
        data["cost_updated_on"] = date.today()
    return {"data": patch(ctx, resource, data, "resource")}


@router.delete("/{resource_id}", status_code=204, summary="Eliminar recurso (o desactivarlo si está en uso)")
def delete_resource(resource_id: uuid.UUID, ctx: Ctx = Depends(require("resources.write"))):
    resource = get_or_404(ctx, Resource, resource_id, "Recurso")
    used = ctx.db.execute(select(func.count()).select_from(ItemResource).where(ItemResource.resource_id == resource.id)).scalar_one()
    used += ctx.db.execute(select(func.count()).select_from(CatalogItemResource)
                           .where(CatalogItemResource.resource_id == resource.id)).scalar_one()
    if used:
        resource.is_active = False
        audit(ctx, "deactivate", "resource", resource.id, resource.name)
    else:
        ctx.db.delete(resource)
        audit(ctx, "delete", "resource", resource.id, resource.name)
