from __future__ import annotations

import uuid
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import Field
from sqlalchemy import func, select

from app.core.audit import audit
from app.core.deps import Ctx, get_ctx, require
from app.core.pagination import One, Page, PageParams, Schema, apply_search, paginate
from app.domain.enums import OFFERED_STATUSES, QUOTE_STATUS_LABELS
from app.domain.margins import margin_on_sale_pct
from app.domain.money import money
from app.models import (
    ActualCost,
    Client,
    Project,
    QuoteCalculation,
    QuoteHeader,
    QuoteVersion,
    Resource,
    SalesActivity,
    User,
)

from .common import get_or_404, patch

router = APIRouter(tags=["Informes y rentabilidad"])
ZERO = Decimal("0.00")


def _pct(part: Decimal | int, whole: Decimal | int) -> Decimal | None:
    if not whole:
        return None
    return (Decimal(part) / Decimal(whole) * 100).quantize(Decimal("0.01"))


class Task(Schema):
    kind: Literal["activity", "next_action", "overdue_offer", "approval", "draft"]
    title: str
    detail: str | None = None
    due: date | None = None
    quote_id: uuid.UUID | None = None
    version_id: uuid.UUID | None = None
    activity_id: uuid.UUID | None = None


class MonthPoint(Schema):
    month: str
    offered: Decimal
    contracted: Decimal


class StatusCount(Schema):
    status: str
    label: str
    count: int
    amount: Decimal


class RecentQuote(Schema):
    id: uuid.UUID
    version_id: uuid.UUID | None
    number: str
    title: str
    client_name: str
    status: str
    taxable_base: Decimal | None
    updated_at: datetime


class Dashboard(Schema):
    period_from: date
    period_to: date
    quotes_count: int
    offers_count: int
    won_count: int
    offered_amount: Decimal
    contracted_amount: Decimal
    open_amount: Decimal
    conversion_rate: Decimal | None = Field(description="Aceptadas / ofertas resueltas (aceptadas + rechazadas + caducadas)")
    conversion_rate_amount: Decimal | None
    avg_margin_offered: Decimal | None = Field(description="Margen sobre venta ponderado. Solo con costs.view")
    avg_margin_won: Decimal | None
    by_status: list[StatusCount]
    monthly: list[MonthPoint]
    tasks: list[Task]
    recent: list[RecentQuote]
    parameters_pending_validation: bool


def _rows(ctx: Ctx, date_from: date, date_to: date):
    start = datetime.combine(date_from, datetime.min.time(), UTC)
    end = datetime.combine(date_to, datetime.max.time(), UTC)
    return ctx.db.execute(
        select(QuoteHeader, QuoteCalculation, Client.name, QuoteVersion)
        .join(Client, Client.id == QuoteHeader.client_id)
        .outerjoin(QuoteVersion, QuoteVersion.id == QuoteHeader.current_version_id)
        .outerjoin(QuoteCalculation, QuoteCalculation.version_id == QuoteHeader.current_version_id)
        .where(QuoteHeader.created_at >= start, QuoteHeader.created_at <= end)
    ).all()


@router.get("/dashboard", response_model=One[Dashboard], summary="Indicadores del panel principal")
def dashboard(ctx: Ctx = Depends(require("quotes.read")), date_from: date | None = None, date_to: date | None = None):
    today = date.today()
    date_to = date_to or today
    date_from = date_from or date(today.year, 1, 1)
    rows = _rows(ctx, date_from, date_to)
    show_costs = ctx.can("costs.view")

    def base(calc):
        return calc.taxable_base if calc else ZERO

    offered = [(q, c) for q, c, _, _ in rows if q.status in OFFERED_STATUSES]
    won = [(q, c) for q, c in offered if q.status == "accepted"]
    resolved = [(q, c) for q, c in offered if q.status in ("accepted", "rejected", "expired")]
    open_rows = [(q, c) for q, c in offered if q.status in ("sent", "pending", "negotiation")]

    def weighted_margin(pairs):
        if not show_costs:
            return None
        pairs = [(q, c) for q, c in pairs if c and c.total_cost > 0]
        sale = sum((c.taxable_base for _, c in pairs), ZERO)
        cost = sum((c.total_cost for _, c in pairs), ZERO)
        return margin_on_sale_pct(sale, cost) if pairs else None

    by_status = []
    for status, label in QUOTE_STATUS_LABELS.items():
        subset = [(q, c) for q, c, _, _ in rows if q.status == status]
        by_status.append({"status": status, "label": label, "count": len(subset),
                          "amount": sum((base(c) for _, c in subset), ZERO)})

    months: dict[str, dict[str, Decimal]] = {}
    cursor = date(date_to.year, date_to.month, 1)
    for _ in range(12):
        months[cursor.strftime("%Y-%m")] = {"offered": ZERO, "contracted": ZERO}
        cursor = (cursor - timedelta(days=1)).replace(day=1)
    for q, c in offered:
        key = (q.sent_at or q.created_at).strftime("%Y-%m")
        if key in months:
            months[key]["offered"] += base(c)
    for q, c in won:
        key = (q.decided_at or q.updated_at).strftime("%Y-%m")
        if key in months:
            months[key]["contracted"] += base(c)

    tasks: list[dict] = []
    if ctx.can("crm.read"):
        soon = datetime.now(UTC) + timedelta(days=7)
        for a, number in ctx.db.execute(
            select(SalesActivity, QuoteHeader.number).outerjoin(QuoteHeader, QuoteHeader.id == SalesActivity.quote_id)
            .where(SalesActivity.completed_at.is_(None), SalesActivity.due_at.is_not(None), SalesActivity.due_at <= soon)
            .order_by(SalesActivity.due_at).limit(20)
        ).all():
            tasks.append({"kind": "activity", "title": a.subject, "detail": number, "due": a.due_at.date(),
                          "quote_id": a.quote_id, "activity_id": a.id})
    all_open = ctx.db.execute(
        select(QuoteHeader, QuoteVersion).outerjoin(QuoteVersion, QuoteVersion.id == QuoteHeader.current_version_id)
        .where(QuoteHeader.status.in_(["draft", "preparing", "sent", "pending", "negotiation"]))
    ).all()
    for q, v in all_open:
        common = {"quote_id": q.id, "version_id": q.current_version_id}
        if q.next_action_at and q.next_action_at <= today + timedelta(days=7):
            tasks.append({"kind": "next_action", "title": q.next_action or "Seguimiento", "detail": f"{q.number} · {q.title}",
                          "due": q.next_action_at, **common})
        if v and v.valid_until and v.valid_until < today and q.status in ("sent", "pending", "negotiation"):
            tasks.append({"kind": "overdue_offer", "title": "Oferta con validez vencida",
                          "detail": f"{q.number} · {q.title}", "due": v.valid_until, **common})
        if v and v.status == "draft" and v.approval_status == "required":
            tasks.append({"kind": "approval", "title": "Pendiente de aprobación", "detail": f"{q.number} · {q.title}",
                          "due": None, **common})
    tasks.sort(key=lambda t: (t["due"] is None, t["due"] or today))

    recent = sorted(rows, key=lambda r: r[0].updated_at, reverse=True)[:8]
    from app.models import Company
    from app.services.settings import load_settings

    cfg = load_settings(ctx.db.get(Company, ctx.company_id).settings)
    offered_amount = sum((base(c) for _, c in offered), ZERO)
    won_amount = sum((base(c) for _, c in won), ZERO)
    return {"data": {
        "period_from": date_from, "period_to": date_to, "quotes_count": len(rows), "offers_count": len(offered),
        "won_count": len(won), "offered_amount": offered_amount, "contracted_amount": won_amount,
        "open_amount": sum((base(c) for _, c in open_rows), ZERO),
        "conversion_rate": _pct(len(won), len(resolved)),
        "conversion_rate_amount": _pct(won_amount, sum((base(c) for _, c in resolved), ZERO)),
        "avg_margin_offered": weighted_margin(offered), "avg_margin_won": weighted_margin(won),
        "by_status": by_status,
        "monthly": [{"month": k, **v} for k, v in sorted(months.items())],
        "tasks": tasks[:30],
        "recent": [{"id": q.id, "version_id": q.current_version_id, "number": q.number, "title": q.title,
                    "client_name": name, "status": q.status, "taxable_base": c.taxable_base if c else None,
                    "updated_at": q.updated_at} for q, c, name, _ in recent],
        "parameters_pending_validation": not cfg.parameters_validated,
    }}


class ConversionRow(Schema):
    key: str
    label: str
    quotes: int
    offered: int
    won: int
    lost: int
    offered_amount: Decimal
    won_amount: Decimal
    conversion_rate: Decimal | None
    margin_pct: Decimal | None = None


@router.get("/reports/conversion", response_model=One[list[ConversionRow]], summary="Conversión de ofertas")
def conversion(ctx: Ctx = Depends(require("reports.view")), date_from: date | None = None, date_to: date | None = None,
               group_by: Literal["client", "owner", "month", "province"] = "client"):
    today = date.today()
    rows = _rows(ctx, date_from or date(today.year, 1, 1), date_to or today)
    owners = {u.id: u.full_name for u in ctx.db.execute(select(User)).scalars()}
    show_costs = ctx.can("costs.view")
    groups: dict[str, dict] = {}
    for q, c, client_name, v in rows:
        if group_by == "client":
            key, label = str(q.client_id), client_name
        elif group_by == "owner":
            key, label = str(q.owner_id), owners.get(q.owner_id, "—")
        elif group_by == "province":
            key = label = (v.province if v and v.province else "Sin provincia")
        else:
            key = label = q.created_at.strftime("%Y-%m")
        g = groups.setdefault(key, {"key": key, "label": label, "quotes": 0, "offered": 0, "won": 0, "lost": 0,
                                    "offered_amount": ZERO, "won_amount": ZERO, "_sale": ZERO, "_cost": ZERO})
        g["quotes"] += 1
        amount = c.taxable_base if c else ZERO
        if q.status in OFFERED_STATUSES:
            g["offered"] += 1
            g["offered_amount"] += amount
            if c and c.total_cost > 0:
                g["_sale"] += c.taxable_base
                g["_cost"] += c.total_cost
        if q.status == "accepted":
            g["won"] += 1
            g["won_amount"] += amount
        if q.status in ("rejected", "expired"):
            g["lost"] += 1
    out = []
    for g in groups.values():
        g["conversion_rate"] = _pct(g["won"], g["won"] + g["lost"])
        g["margin_pct"] = margin_on_sale_pct(g["_sale"], g["_cost"]) if (show_costs and g["_cost"] > 0) else None
        out.append(g)
    out.sort(key=lambda g: g["label"] if group_by == "month" else -g["offered_amount"])
    return {"data": out}


class CategoryDeviation(Schema):
    category: str
    estimated: Decimal
    actual: Decimal
    deviation: Decimal


class ProfitabilityRow(Schema):
    project_id: uuid.UUID
    code: str
    name: str
    client_name: str
    status: str
    quote_number: str | None
    contract_amount: Decimal | None
    estimated_cost: Decimal | None
    actual_cost: Decimal
    estimated_margin_pct: Decimal | None
    actual_margin_pct: Decimal | None
    cost_deviation: Decimal | None
    cost_deviation_pct: Decimal | None
    by_category: list[CategoryDeviation]


@router.get("/reports/profitability", response_model=One[list[ProfitabilityRow]],
            summary="Rentabilidad: coste previsto frente a coste real por obra")
def profitability(ctx: Ctx = Depends(require("reports.view", "costs.view")), project_id: uuid.UUID | None = None):
    db = ctx.db
    stmt = (select(Project, Client.name, QuoteVersion, QuoteHeader.number)
            .join(Client, Client.id == Project.client_id)
            .outerjoin(QuoteVersion, QuoteVersion.id == Project.awarded_version_id)
            .outerjoin(QuoteHeader, QuoteHeader.id == QuoteVersion.quote_id))
    if project_id:
        stmt = stmt.where(Project.id == project_id)
    actual: dict[uuid.UUID, dict[str, Decimal]] = {}
    for pid, category, amount in db.execute(
        select(ActualCost.project_id, ActualCost.category, func.sum(ActualCost.amount))
        .group_by(ActualCost.project_id, ActualCost.category)
    ).all():
        actual.setdefault(pid, {})[category] = amount
    out = []
    for project, client_name, version, number in db.execute(stmt.order_by(Project.code)).all():
        real = actual.get(project.id, {})
        if version is None and not real:
            continue
        estimated_by: dict[str, Decimal] = {}
        estimated_total = None
        if version is not None and version.snapshot:
            eco = version.snapshot["state"]["economics"]
            estimated_total = Decimal(eco["total_cost"])
            estimated_by = {k: Decimal(v) for k, v in eco["cost_by_type"].items()}
            if Decimal(eco["indirect_cost"]) > 0:
                estimated_by["indirect"] = Decimal(eco["indirect_cost"])
        actual_total = sum(real.values(), ZERO)
        contract = project.contract_amount
        categories = sorted(set(estimated_by) | set(real))
        deviation = (actual_total - estimated_total) if estimated_total is not None else None
        out.append({
            "project_id": project.id, "code": project.code, "name": project.name, "client_name": client_name,
            "status": project.status, "quote_number": number, "contract_amount": contract,
            "estimated_cost": estimated_total, "actual_cost": actual_total,
            "estimated_margin_pct": margin_on_sale_pct(contract, estimated_total)
            if contract and estimated_total is not None else None,
            "actual_margin_pct": margin_on_sale_pct(contract, actual_total) if contract and actual_total else None,
            "cost_deviation": deviation,
            "cost_deviation_pct": _pct(deviation, estimated_total) if deviation is not None and estimated_total else None,
            "by_category": [{"category": c, "estimated": estimated_by.get(c, ZERO), "actual": real.get(c, ZERO),
                             "deviation": real.get(c, ZERO) - estimated_by.get(c, ZERO)} for c in categories],
        })
    return {"data": out}


# ------------------------------------------------------------------ costes reales
CostCategory = Literal["material", "labor", "machinery", "consumable", "transport", "subcontract", "indirect"]


class ActualCostIn(Schema):
    project_id: uuid.UUID
    resource_id: uuid.UUID | None = None
    category: CostCategory
    description: str = Field(min_length=1, max_length=300)
    cost_date: date
    quantity: Decimal | None = Field(None, ge=0, max_digits=18, decimal_places=6)
    unit_cost: Decimal | None = Field(None, ge=0, max_digits=18, decimal_places=6)
    amount: Decimal | None = Field(None, max_digits=18, decimal_places=2,
                                   description="Si se omite se calcula como cantidad × coste unitario. "
                                               "Admite negativos para abonos.")
    supplier: str | None = Field(None, max_length=200)
    document_ref: str | None = Field(None, max_length=120)


class ActualCostOut(ActualCostIn):
    id: uuid.UUID
    amount: Decimal
    project_name: str | None = None
    created_at: datetime


def _cost_values(ctx: Ctx, data: dict) -> dict:
    get_or_404(ctx, Project, data["project_id"], "Obra")
    if data.get("resource_id"):
        get_or_404(ctx, Resource, data["resource_id"], "Recurso")
    if data.get("amount") is None:
        if data.get("quantity") is None or data.get("unit_cost") is None:
            from app.core.errors import Unprocessable

            raise Unprocessable("Indique el importe o bien cantidad y coste unitario")
        data["amount"] = money(data["quantity"] * data["unit_cost"])
    return data


@router.get("/actual-costs", response_model=Page[ActualCostOut], summary="Costes reales imputados a obras")
def list_costs(params: PageParams = Depends(), ctx: Ctx = Depends(require("actual_costs.read")),
               project_id: uuid.UUID | None = None, category: CostCategory | None = None):
    stmt = select(ActualCost, Project.name).join(Project, Project.id == ActualCost.project_id)
    stmt = apply_search(stmt, params.q, [ActualCost.description, ActualCost.supplier, ActualCost.document_ref])
    if project_id:
        stmt = stmt.where(ActualCost.project_id == project_id)
    if category:
        stmt = stmt.where(ActualCost.category == category)
    rows, meta = paginate(ctx.db, stmt, params, {
        "cost_date": ActualCost.cost_date, "amount": ActualCost.amount, "category": ActualCost.category,
    }, "-cost_date", scalars=False)
    return {"data": [{**{c.key: getattr(a, c.key) for c in ActualCost.__table__.columns}, "project_name": name}
                     for a, name in rows], "meta": meta}


@router.post("/actual-costs", response_model=One[ActualCostOut], status_code=201, summary="Registrar coste real")
def create_cost(body: ActualCostIn, ctx: Ctx = Depends(require("actual_costs.write"))):
    cost = ActualCost(company_id=ctx.company_id, created_by=ctx.user.id, **_cost_values(ctx, body.model_dump()))
    ctx.db.add(cost)
    ctx.db.flush()
    ctx.db.refresh(cost)
    audit(ctx, "create", "actual_cost", cost.id, cost.description, {"amount": str(cost.amount)})
    return {"data": cost}


@router.patch("/actual-costs/{cost_id}", response_model=One[ActualCostOut], summary="Editar coste real")
def update_cost(cost_id: uuid.UUID, body: ActualCostIn, ctx: Ctx = Depends(require("actual_costs.write"))):
    cost = get_or_404(ctx, ActualCost, cost_id, "Coste")
    return {"data": patch(ctx, cost, _cost_values(ctx, body.model_dump()), "actual_cost", "description")}


@router.delete("/actual-costs/{cost_id}", status_code=204, summary="Eliminar coste real")
def delete_cost(cost_id: uuid.UUID, ctx: Ctx = Depends(require("actual_costs.write"))):
    cost = get_or_404(ctx, ActualCost, cost_id, "Coste")
    ctx.db.delete(cost)
    audit(ctx, "delete", "actual_cost", cost.id, cost.description, {"amount": str(cost.amount)})


_ = get_ctx
