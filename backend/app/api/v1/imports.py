from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Literal

from fastapi import APIRouter, Depends, File, UploadFile
from pydantic import Field
from sqlalchemy import select

from app.core.audit import audit
from app.core.deps import Ctx, require
from app.core.errors import Conflict
from app.core.pagination import One, Schema
from app.models import ImportJob, User
from app.services.imports import (
    ENTITIES,
    commit_rows,
    parse_table,
    suggest_mapping,
    validate_rows,
)

from .common import get_or_404

router = APIRouter(prefix="/imports", tags=["Importación"])

Entity = Literal["clients", "resources", "catalog", "tariffs"]


class FieldOut(Schema):
    key: str
    label: str
    required: bool


class EntityOut(Schema):
    key: str
    label: str
    fields: list[FieldOut]


class UploadOut(Schema):
    job_id: uuid.UUID
    entity: str
    filename: str
    total_rows: int
    columns: list[str]
    sample: list[dict[str, str]]
    suggested_mapping: dict[str, str | None]
    fields: list[FieldOut]


class MappingIn(Schema):
    mapping: dict[str, str | None] = Field(description="campo de STRUCTIA -> columna del archivo")


class RowOut(Schema):
    row: int
    status: Literal["valid", "duplicate", "error"]
    messages: list[str]
    values: dict[str, str]


class PreviewOut(Schema):
    valid: int
    duplicates: int
    errors: int
    rows: list[RowOut]


class CommitOut(Schema):
    created: int
    duplicates: int
    errors: int
    skipped_rows: list[RowOut]


class JobOut(Schema):
    id: uuid.UUID
    entity: str
    filename: str
    status: str
    user_name: str | None = None
    result: dict | None
    created_at: datetime
    committed_at: datetime | None


def _fields(entity: str) -> list[dict]:
    return [{"key": f.key, "label": f.label, "required": f.required} for f in ENTITIES[entity]["fields"]]


def _authorize(ctx: Ctx, entity: str) -> None:
    ctx.require(ENTITIES[entity]["permission"])


@router.get("/entities", response_model=One[list[EntityOut]], summary="Entidades importables y sus campos")
def entities(ctx: Ctx = Depends(require("imports.run"))):
    return {"data": [{"key": k, "label": v["label"], "fields": _fields(k)} for k, v in ENTITIES.items()]}


@router.post("/{entity}/upload", response_model=One[UploadOut], status_code=201,
             summary="Paso 1 · Subir archivo Excel o CSV")
def upload(entity: Entity, file: UploadFile = File(...), ctx: Ctx = Depends(require("imports.run"))):
    _authorize(ctx, entity)
    columns, rows = parse_table(file.filename or "archivo", file.file.read())
    job = ImportJob(company_id=ctx.company_id, user_id=ctx.user.id, entity=entity,
                    filename=(file.filename or "archivo")[:260], columns=columns, rows=rows)
    ctx.db.add(job)
    ctx.db.flush()
    return {"data": {
        "job_id": job.id, "entity": entity, "filename": job.filename, "total_rows": len(rows), "columns": columns,
        "sample": rows[:8], "suggested_mapping": suggest_mapping(entity, columns), "fields": _fields(entity),
    }}


def _job(ctx: Ctx, job_id: uuid.UUID, lock: bool = False) -> ImportJob:
    job = get_or_404(ctx, ImportJob, job_id, "Importación", lock=lock)
    _authorize(ctx, job.entity)
    if job.status == "committed":
        raise Conflict("Esta importación ya se confirmó", code="ALREADY_COMMITTED")
    return job


def _row_out(r) -> dict:
    return {"row": r.row, "status": r.status, "messages": r.messages, "values": {k: str(v) for k, v in r.values.items()}}


@router.post("/jobs/{job_id}/preview", response_model=One[PreviewOut],
             summary="Paso 2 · Validar con el mapeo de columnas (no escribe nada)")
def preview(job_id: uuid.UUID, body: MappingIn, ctx: Ctx = Depends(require("imports.run"))):
    job = _job(ctx, job_id)
    results = validate_rows(ctx, job.entity, body.mapping, job.rows)
    return {"data": {
        "valid": sum(r.status == "valid" for r in results), "duplicates": sum(r.status == "duplicate" for r in results),
        "errors": sum(r.status == "error" for r in results), "rows": [_row_out(r) for r in results[:300]],
    }}


@router.post("/jobs/{job_id}/commit", response_model=One[CommitOut],
             summary="Paso 3 · Confirmar: importa las filas válidas",
             description="Duplicados y filas con error se omiten. Las tarifas nunca sobrescriben el histórico.")
def commit(job_id: uuid.UUID, body: MappingIn, ctx: Ctx = Depends(require("imports.run"))):
    job = _job(ctx, job_id, lock=True)
    results = validate_rows(ctx, job.entity, body.mapping, job.rows)
    created = commit_rows(ctx, job.entity, results)
    skipped = [r for r in results if r.status != "valid"]
    summary = {"created": created, "duplicates": sum(r.status == "duplicate" for r in results),
               "errors": sum(r.status == "error" for r in results)}
    job.status, job.mapping, job.committed_at = "committed", body.mapping, datetime.now(UTC)
    job.result = {**summary, "skipped": [_row_out(r) for r in skipped[:200]]}
    job.rows = []  # los datos en bruto no se conservan tras confirmar
    ctx.db.flush()
    audit(ctx, "import", job.entity, job.id, job.filename, summary)
    return {"data": {**summary, "skipped_rows": [_row_out(r) for r in skipped[:200]]}}


@router.get("/jobs", response_model=One[list[JobOut]], summary="Registro de importaciones")
def jobs(ctx: Ctx = Depends(require("imports.run"))):
    rows = ctx.db.execute(
        select(ImportJob, User.full_name).outerjoin(User, User.id == ImportJob.user_id)
        .order_by(ImportJob.created_at.desc()).limit(100)
    ).all()
    return {"data": [{"id": j.id, "entity": j.entity, "filename": j.filename, "status": j.status, "user_name": name,
                      "result": j.result, "created_at": j.created_at, "committed_at": j.committed_at}
                     for j, name in rows]}
