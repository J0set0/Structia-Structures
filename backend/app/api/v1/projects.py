from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Literal

from fastapi import APIRouter, Depends, Query
from pydantic import Field
from sqlalchemy import func, select

from app.core.audit import audit
from app.core.deps import Ctx, require
from app.core.errors import Conflict
from app.core.pagination import One, Page, PageParams, Schema, apply_search, paginate
from app.models import ActualCost, Client, Project, QuoteHeader

from .common import create, get_or_404, patch

router = APIRouter(prefix="/projects", tags=["Obras"])

Difficulty = Literal["baja", "media", "alta", "muy_alta"]
ProjectStatus = Literal["prospect", "quoting", "won", "in_progress", "finished", "lost"]


class ProjectIn(Schema):
    client_id: uuid.UUID
    code: str | None = Field(None, max_length=40, description="Si se omite se genera automáticamente")
    name: str = Field(min_length=1, max_length=200)
    address: str | None = None
    city: str | None = Field(None, max_length=120)
    province: str | None = Field(None, max_length=80)
    surface_m2: Decimal | None = Field(None, ge=0, max_digits=18, decimal_places=6)
    floors_above: int | None = Field(None, ge=0, le=200)
    floors_below: int | None = Field(None, ge=0, le=50)
    typology: str | None = Field(None, max_length=80)
    difficulty: Difficulty | None = None
    status: ProjectStatus = "prospect"
    start_date: date | None = None
    end_date: date | None = None
    notes: str | None = None


class ProjectPatch(ProjectIn):
    client_id: uuid.UUID | None = None
    name: str | None = Field(None, min_length=1, max_length=200)
    status: ProjectStatus | None = None


class ProjectOut(ProjectIn):
    id: uuid.UUID
    code: str
    client_name: str | None = None
    awarded_version_id: uuid.UUID | None
    contract_amount: Decimal | None
    is_demo: bool
    created_at: datetime
    updated_at: datetime


def _out(project: Project, client_name: str | None) -> dict:
    return {**{c.key: getattr(project, c.key) for c in Project.__table__.columns}, "client_name": client_name}


def _next_code(ctx: Ctx) -> str:
    year = date.today().year
    count = ctx.db.execute(select(func.count()).select_from(Project).where(Project.code.like(f"OB-{year}-%"))).scalar_one()
    while True:
        count += 1
        code = f"OB-{year}-{count:03d}"
        if not ctx.db.execute(select(Project.id).where(Project.code == code)).first():
            return code


@router.get("", response_model=Page[ProjectOut], summary="Listar obras")
def list_projects(
    params: PageParams = Depends(), ctx: Ctx = Depends(require("projects.read")),
    client_id: uuid.UUID | None = None, status: ProjectStatus | None = None,
    province: str | None = Query(None, max_length=80),
):
    stmt = select(Project, Client.name).join(Client, Client.id == Project.client_id)
    stmt = apply_search(stmt, params.q, [Project.name, Project.code, Project.city, Client.name])
    if client_id:
        stmt = stmt.where(Project.client_id == client_id)
    if status:
        stmt = stmt.where(Project.status == status)
    if province:
        stmt = stmt.where(func.lower(Project.province) == province.lower())
    rows, meta = paginate(ctx.db, stmt, params, {
        "name": Project.name, "code": Project.code, "client": Client.name, "province": Project.province,
        "surface_m2": Project.surface_m2, "status": Project.status, "created_at": Project.created_at,
    }, "-created_at", scalars=False)
    return {"data": [_out(p, name) for p, name in rows], "meta": meta}


@router.post("", response_model=One[ProjectOut], status_code=201, summary="Crear obra")
def create_project(body: ProjectIn, ctx: Ctx = Depends(require("projects.write"))):
    client = get_or_404(ctx, Client, body.client_id, "Cliente")
    data = body.model_dump()
    data["code"] = (data["code"] or "").strip() or _next_code(ctx)
    project = create(ctx, Project, data, "project")
    return {"data": _out(project, client.name)}


@router.get("/{project_id}", response_model=One[ProjectOut], summary="Detalle de obra")
def get_project(project_id: uuid.UUID, ctx: Ctx = Depends(require("projects.read"))):
    project = get_or_404(ctx, Project, project_id, "Obra")
    client = ctx.db.get(Client, project.client_id)
    return {"data": _out(project, client.name if client else None)}


@router.patch("/{project_id}", response_model=One[ProjectOut], summary="Editar obra")
def update_project(project_id: uuid.UUID, body: ProjectPatch, ctx: Ctx = Depends(require("projects.write"))):
    project = get_or_404(ctx, Project, project_id, "Obra")
    data = body.model_dump(exclude_unset=True)
    for required in ("client_id", "name", "status", "code"):
        if required in data and data[required] is None:
            data.pop(required)
    if "client_id" in data:
        get_or_404(ctx, Client, data["client_id"], "Cliente")
    patch(ctx, project, data, "project")
    client = ctx.db.get(Client, project.client_id)
    return {"data": _out(project, client.name if client else None)}


@router.delete("/{project_id}", status_code=204, summary="Eliminar obra sin presupuestos ni costes")
def delete_project(project_id: uuid.UUID, ctx: Ctx = Depends(require("projects.write"))):
    project = get_or_404(ctx, Project, project_id, "Obra")
    used = ctx.db.execute(select(func.count()).select_from(QuoteHeader).where(QuoteHeader.project_id == project.id)).scalar_one()
    used += ctx.db.execute(select(func.count()).select_from(ActualCost).where(ActualCost.project_id == project.id)).scalar_one()
    if used:
        raise Conflict("La obra tiene presupuestos o costes reales asociados y no puede eliminarse", code="IN_USE")
    ctx.db.delete(project)
    audit(ctx, "delete", "project", project.id, project.name)
