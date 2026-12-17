from __future__ import annotations

import uuid
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import Field
from sqlalchemy import select

from app.core.audit import audit
from app.core.deps import Ctx, require
from app.core.pagination import One, Page, PageParams, Schema, apply_search, paginate
from app.domain.enums import QUOTE_STATUS_LABELS, QuoteStatus
from app.models import Client, QuoteHeader, SalesActivity, User
from app.services import quote_lifecycle as life

from .common import get_or_404, patch
from .quotes import QuoteRow, _quote_query, _quote_row

router = APIRouter(prefix="/crm", tags=["CRM y seguimiento"])

ActivityType = Literal["call", "email", "meeting", "visit", "note", "task"]


class PipelineColumn(Schema):
    status: str
    label: str
    count: int
    amount: Decimal
    quotes: list[QuoteRow]


class ActivityIn(Schema):
    quote_id: uuid.UUID | None = None
    client_id: uuid.UUID | None = None
    type: ActivityType
    subject: str = Field(min_length=1, max_length=240)
    notes: str | None = None
    due_at: datetime | None = None
    completed_at: datetime | None = None
    outcome: str | None = Field(None, max_length=400)


class ActivityPatch(Schema):
    type: ActivityType | None = None
    subject: str | None = Field(None, min_length=1, max_length=240)
    notes: str | None = None
    due_at: datetime | None = None
    completed_at: datetime | None = None
    outcome: str | None = Field(None, max_length=400)


class ActivityOut(ActivityIn):
    id: uuid.UUID
    user_id: uuid.UUID
    user_name: str | None = None
    quote_number: str | None = None
    client_name: str | None = None
    created_at: datetime


class ExpireOut(Schema):
    expired: int


@router.get("/pipeline", response_model=One[list[PipelineColumn]], summary="Pipeline comercial por estado")
def pipeline(ctx: Ctx = Depends(require("crm.read", "quotes.read")), owner_id: uuid.UUID | None = None,
             include_closed_days: int = 90):
    stmt = _quote_query()
    if owner_id:
        stmt = stmt.where(QuoteHeader.owner_id == owner_id)
    rows = [_quote_row(ctx, r) for r in ctx.db.execute(stmt.order_by(QuoteHeader.updated_at.desc())).all()]
    cutoff = datetime.now(UTC).timestamp() - include_closed_days * 86400
    columns = []
    for status in QuoteStatus:
        quotes = [r for r in rows if r["status"] == status.value]
        if status.value in ("accepted", "rejected", "expired"):
            quotes = [r for r in quotes if (r["decided_at"] or r["updated_at"]).timestamp() >= cutoff]
        columns.append({
            "status": status.value, "label": QUOTE_STATUS_LABELS[status.value], "count": len(quotes),
            "amount": sum((r["taxable_base"] or Decimal(0) for r in quotes), Decimal(0)), "quotes": quotes,
        })
    return {"data": columns}


@router.post("/expire-overdue", response_model=One[ExpireOut], summary="Caducar ofertas con validez vencida")
def expire_overdue(ctx: Ctx = Depends(require("crm.write"))):
    return {"data": {"expired": life.expire_overdue(ctx)}}


def _activity_query():
    return (select(SalesActivity, User.full_name, QuoteHeader.number, Client.name)
            .outerjoin(User, User.id == SalesActivity.user_id)
            .outerjoin(QuoteHeader, QuoteHeader.id == SalesActivity.quote_id)
            .outerjoin(Client, Client.id == SalesActivity.client_id))


def _activity_out(row) -> dict:
    a, user_name, number, client_name = row
    return {**{c.key: getattr(a, c.key) for c in SalesActivity.__table__.columns},
            "user_name": user_name, "quote_number": number, "client_name": client_name}


@router.get("/activities", response_model=Page[ActivityOut], summary="Actividades y tareas comerciales")
def list_activities(
    params: PageParams = Depends(), ctx: Ctx = Depends(require("crm.read")),
    quote_id: uuid.UUID | None = None, client_id: uuid.UUID | None = None, pending: bool | None = None,
    due_before: date | None = None, mine: bool = False,
):
    stmt = apply_search(_activity_query(), params.q, [SalesActivity.subject, SalesActivity.notes, Client.name])
    if quote_id:
        stmt = stmt.where(SalesActivity.quote_id == quote_id)
    if client_id:
        stmt = stmt.where(SalesActivity.client_id == client_id)
    if pending is True:
        stmt = stmt.where(SalesActivity.completed_at.is_(None), SalesActivity.due_at.is_not(None))
    elif pending is False:
        stmt = stmt.where(SalesActivity.completed_at.is_not(None))
    if due_before:
        stmt = stmt.where(SalesActivity.due_at < datetime.combine(due_before, datetime.max.time(), UTC))
    if mine:
        stmt = stmt.where(SalesActivity.user_id == ctx.user.id)
    rows, meta = paginate(ctx.db, stmt, params, {
        "due_at": SalesActivity.due_at, "created_at": SalesActivity.created_at, "completed_at": SalesActivity.completed_at,
    }, "-created_at", scalars=False)
    return {"data": [_activity_out(r) for r in rows], "meta": meta}


@router.post("/activities", response_model=One[ActivityOut], status_code=201, summary="Registrar actividad o tarea")
def create_activity(body: ActivityIn, ctx: Ctx = Depends(require("crm.write"))):
    data = body.model_dump()
    if data["quote_id"]:
        quote = get_or_404(ctx, QuoteHeader, data["quote_id"], "Presupuesto")
        data["client_id"] = data["client_id"] or quote.client_id
    if data["client_id"]:
        get_or_404(ctx, Client, data["client_id"], "Cliente")
    if data["type"] != "task" and data["due_at"] is None and data["completed_at"] is None:
        data["completed_at"] = datetime.now(UTC)  # una llamada o nota registrada ya ha ocurrido
    activity = SalesActivity(company_id=ctx.company_id, user_id=ctx.user.id, **data)
    ctx.db.add(activity)
    ctx.db.flush()
    audit(ctx, "create", "sales_activity", activity.id, activity.subject)
    return {"data": _activity_out(ctx.db.execute(_activity_query().where(SalesActivity.id == activity.id)).first())}


@router.patch("/activities/{activity_id}", response_model=One[ActivityOut], summary="Editar actividad")
def update_activity(activity_id: uuid.UUID, body: ActivityPatch, ctx: Ctx = Depends(require("crm.write"))):
    activity = get_or_404(ctx, SalesActivity, activity_id, "Actividad")
    data = body.model_dump(exclude_unset=True)
    for key in ("type", "subject"):
        if key in data and data[key] is None:
            data.pop(key)
    patch(ctx, activity, data, "sales_activity", "subject")
    return {"data": _activity_out(ctx.db.execute(_activity_query().where(SalesActivity.id == activity.id)).first())}


class CompleteIn(Schema):
    outcome: str | None = Field(None, max_length=400)


@router.post("/activities/{activity_id}/complete", response_model=One[ActivityOut], summary="Completar tarea")
def complete_activity(activity_id: uuid.UUID, body: CompleteIn, ctx: Ctx = Depends(require("crm.write"))):
    activity = get_or_404(ctx, SalesActivity, activity_id, "Actividad")
    activity.completed_at = activity.completed_at or datetime.now(UTC)
    if body.outcome:
        activity.outcome = body.outcome
    ctx.db.flush()
    return {"data": _activity_out(ctx.db.execute(_activity_query().where(SalesActivity.id == activity.id)).first())}


@router.delete("/activities/{activity_id}", status_code=204, summary="Eliminar actividad")
def delete_activity(activity_id: uuid.UUID, ctx: Ctx = Depends(require("crm.write"))):
    activity = get_or_404(ctx, SalesActivity, activity_id, "Actividad")
    ctx.db.delete(activity)
    audit(ctx, "delete", "sales_activity", activity.id, activity.subject)
