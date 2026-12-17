from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal

from fastapi import APIRouter, Depends, Query
from pydantic import EmailStr, Field
from sqlalchemy import func, select

from app.core.audit import audit
from app.core.deps import Ctx, require
from app.core.pagination import One, Page, PageParams, Schema, apply_search, paginate
from app.models import (
    Client,
    ClientContact,
    Project,
    QuoteCalculation,
    QuoteHeader,
    SalesActivity,
)

from .common import create, get_or_404, patch

router = APIRouter(prefix="/clients", tags=["Clientes"])


class ContactIn(Schema):
    name: str = Field(min_length=1, max_length=160)
    position: str | None = Field(None, max_length=120)
    email: EmailStr | None = None
    phone: str | None = Field(None, max_length=40)
    is_primary: bool = False


class ContactOut(ContactIn):
    id: uuid.UUID
    email: str | None = None


class ClientIn(Schema):
    name: str = Field(min_length=1, max_length=200)
    legal_name: str | None = Field(None, max_length=200)
    tax_id: str | None = Field(None, max_length=30)
    email: EmailStr | None = None
    phone: str | None = Field(None, max_length=40)
    address: str | None = None
    city: str | None = Field(None, max_length=120)
    province: str | None = Field(None, max_length=80)
    postal_code: str | None = Field(None, max_length=12)
    payment_terms: str | None = Field(None, max_length=300)
    notes: str | None = None
    is_active: bool = True


class ClientPatch(ClientIn):
    name: str | None = Field(None, min_length=1, max_length=200)
    is_active: bool | None = None


class ClientOut(ClientIn):
    id: uuid.UUID
    email: str | None = None
    is_demo: bool
    created_at: datetime
    updated_at: datetime


class ClientDetail(ClientOut):
    contacts: list[ContactOut]
    quotes_count: int
    projects_count: int
    offered_amount: Decimal
    won_amount: Decimal


class HistoryEntry(Schema):
    kind: str
    id: uuid.UUID
    date: datetime
    title: str
    status: str | None = None
    amount: Decimal | None = None


def _clean(data: dict) -> dict:
    if "tax_id" in data and data["tax_id"] is not None:
        data["tax_id"] = data["tax_id"].replace(" ", "").upper() or None
    return data


@router.get("", response_model=Page[ClientOut], summary="Listar clientes")
def list_clients(
    params: PageParams = Depends(), ctx: Ctx = Depends(require("clients.read")),
    is_active: bool | None = None, province: str | None = Query(None, max_length=80),
):
    stmt = apply_search(select(Client), params.q, [Client.name, Client.legal_name, Client.tax_id, Client.city, Client.email])
    if is_active is not None:
        stmt = stmt.where(Client.is_active == is_active)
    if province:
        stmt = stmt.where(func.lower(Client.province) == province.lower())
    rows, meta = paginate(ctx.db, stmt, params, {
        "name": Client.name, "city": Client.city, "province": Client.province, "created_at": Client.created_at,
    }, "name")
    return {"data": rows, "meta": meta}


@router.post("", response_model=One[ClientOut], status_code=201, summary="Crear cliente")
def create_client(body: ClientIn, ctx: Ctx = Depends(require("clients.write"))):
    return {"data": create(ctx, Client, _clean(body.model_dump()), "client")}


def _detail(ctx: Ctx, client: Client) -> dict:
    db = ctx.db
    contacts = db.execute(select(ClientContact).where(ClientContact.client_id == client.id)
                          .order_by(ClientContact.is_primary.desc(), ClientContact.name)).scalars().all()
    quotes_count = db.execute(select(func.count()).select_from(QuoteHeader).where(QuoteHeader.client_id == client.id)).scalar_one()
    projects_count = db.execute(select(func.count()).select_from(Project).where(Project.client_id == client.id)).scalar_one()
    base = (select(func.coalesce(func.sum(QuoteCalculation.taxable_base), 0)).select_from(QuoteHeader)
            .where(QuoteHeader.client_id == client.id))
    offered = db.execute(
        base.join(QuoteCalculation, QuoteCalculation.version_id == QuoteHeader.current_version_id)
        .where(QuoteHeader.status.in_(["sent", "pending", "negotiation", "accepted", "rejected", "expired"]))
    ).scalar_one()
    won = db.execute(
        base.join(QuoteCalculation, QuoteCalculation.version_id == QuoteHeader.accepted_version_id)
        .where(QuoteHeader.status == "accepted")
    ).scalar_one()
    return {
        **ClientOut.model_validate(client).model_dump(), "contacts": contacts, "quotes_count": quotes_count,
        "projects_count": projects_count, "offered_amount": offered, "won_amount": won,
    }


@router.get("/{client_id}", response_model=One[ClientDetail], summary="Detalle de cliente")
def get_client(client_id: uuid.UUID, ctx: Ctx = Depends(require("clients.read"))):
    return {"data": _detail(ctx, get_or_404(ctx, Client, client_id, "Cliente"))}


@router.patch("/{client_id}", response_model=One[ClientOut], summary="Editar cliente")
def update_client(client_id: uuid.UUID, body: ClientPatch, ctx: Ctx = Depends(require("clients.write"))):
    client = get_or_404(ctx, Client, client_id, "Cliente")
    data = _clean(body.model_dump(exclude_unset=True))
    for required in ("name", "is_active"):
        if data.get(required, True) is None:
            data.pop(required)
    return {"data": patch(ctx, client, data, "client")}


@router.delete("/{client_id}", status_code=204, summary="Eliminar cliente (o desactivarlo si tiene histórico)")
def delete_client(client_id: uuid.UUID, ctx: Ctx = Depends(require("clients.write"))):
    client = get_or_404(ctx, Client, client_id, "Cliente")
    used = ctx.db.execute(select(func.count()).select_from(QuoteHeader).where(QuoteHeader.client_id == client.id)).scalar_one()
    used += ctx.db.execute(select(func.count()).select_from(Project).where(Project.client_id == client.id)).scalar_one()
    if used:
        client.is_active = False
        audit(ctx, "deactivate", "client", client.id, client.name)
    else:
        ctx.db.delete(client)
        audit(ctx, "delete", "client", client.id, client.name)


@router.post("/{client_id}/contacts", response_model=One[ContactOut], status_code=201, summary="Añadir contacto")
def add_contact(client_id: uuid.UUID, body: ContactIn, ctx: Ctx = Depends(require("clients.write"))):
    client = get_or_404(ctx, Client, client_id, "Cliente")
    contact = ClientContact(company_id=ctx.company_id, client_id=client.id, **body.model_dump())
    ctx.db.add(contact)
    ctx.db.flush()
    _single_primary(ctx, contact)
    audit(ctx, "create", "client_contact", contact.id, f"{client.name} · {contact.name}")
    return {"data": contact}


def _single_primary(ctx: Ctx, contact: ClientContact) -> None:
    if contact.is_primary:
        for other in ctx.db.execute(select(ClientContact).where(
            ClientContact.client_id == contact.client_id, ClientContact.id != contact.id, ClientContact.is_primary
        )).scalars():
            other.is_primary = False


@router.patch("/{client_id}/contacts/{contact_id}", response_model=One[ContactOut], summary="Editar contacto")
def update_contact(client_id: uuid.UUID, contact_id: uuid.UUID, body: ContactIn, ctx: Ctx = Depends(require("clients.write"))):
    contact = get_or_404(ctx, ClientContact, contact_id, "Contacto")
    if contact.client_id != client_id:
        get_or_404(ctx, ClientContact, uuid.uuid4(), "Contacto")
    patch(ctx, contact, body.model_dump(), "client_contact")
    _single_primary(ctx, contact)
    return {"data": contact}


@router.delete("/{client_id}/contacts/{contact_id}", status_code=204, summary="Eliminar contacto")
def delete_contact(client_id: uuid.UUID, contact_id: uuid.UUID, ctx: Ctx = Depends(require("clients.write"))):
    contact = get_or_404(ctx, ClientContact, contact_id, "Contacto")
    if contact.client_id != client_id:
        get_or_404(ctx, ClientContact, uuid.uuid4(), "Contacto")
    ctx.db.delete(contact)
    audit(ctx, "delete", "client_contact", contact.id, contact.name)


@router.get("/{client_id}/history", response_model=One[list[HistoryEntry]], summary="Histórico del cliente")
def client_history(client_id: uuid.UUID, ctx: Ctx = Depends(require("clients.read"))):
    client = get_or_404(ctx, Client, client_id, "Cliente")
    db = ctx.db
    entries: list[dict] = []
    if ctx.can("quotes.read"):
        rows = db.execute(
            select(QuoteHeader, QuoteCalculation.taxable_base)
            .outerjoin(QuoteCalculation, QuoteCalculation.version_id == QuoteHeader.current_version_id)
            .where(QuoteHeader.client_id == client.id)
        ).all()
        entries += [{"kind": "quote", "id": q.id, "date": q.created_at, "title": f"{q.number} · {q.title}",
                     "status": q.status, "amount": amount} for q, amount in rows]
    if ctx.can("projects.read"):
        entries += [{"kind": "project", "id": p.id, "date": p.created_at, "title": f"{p.code} · {p.name}",
                     "status": p.status, "amount": p.contract_amount}
                    for p in db.execute(select(Project).where(Project.client_id == client.id)).scalars()]
    if ctx.can("crm.read"):
        entries += [{"kind": "activity", "id": a.id, "date": a.completed_at or a.due_at or a.created_at,
                     "title": a.subject, "status": a.type, "amount": None}
                    for a in db.execute(select(SalesActivity).where(SalesActivity.client_id == client.id)).scalars()]
    entries.sort(key=lambda e: e["date"], reverse=True)
    return {"data": entries}
