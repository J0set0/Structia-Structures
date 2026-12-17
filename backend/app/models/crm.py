from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import (
    CheckConstraint,
    Date,
    DateTime,
    Index,
    Numeric,
    String,
    Text,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column

from .base import Base, Money, TenantMixin, TimestampMixin, UUIDCol, tenant_fk


class SalesActivity(TenantMixin, TimestampMixin, Base):
    __tablename__ = "sales_activities"
    __extra_args__ = (
        tenant_fk("quote_id", "quote_headers", ondelete="CASCADE"),
        tenant_fk("client_id", "clients"),
        tenant_fk("user_id", "users"),
        CheckConstraint("type IN ('call','email','meeting','visit','note','task')", name="type_valid"),
        Index("ix_sales_activities_quote", "quote_id"),
        Index("ix_sales_activities_due", "company_id", "due_at"),
    )
    quote_id: Mapped[uuid.UUID | None] = mapped_column(UUIDCol)
    client_id: Mapped[uuid.UUID | None] = mapped_column(UUIDCol)
    user_id: Mapped[uuid.UUID] = mapped_column(UUIDCol)
    type: Mapped[str] = mapped_column(String(10))
    subject: Mapped[str] = mapped_column(String(240))
    notes: Mapped[str | None] = mapped_column(Text)
    due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    outcome: Mapped[str | None] = mapped_column(String(400))


class QuoteStatusHistory(TenantMixin, Base):
    """Historial de estados comerciales. Solo inserción (trigger)."""

    __tablename__ = "quote_status_history"
    __extra_args__ = (
        tenant_fk("quote_id", "quote_headers", ondelete="CASCADE"),
        tenant_fk("changed_by", "users"),
        Index("ix_quote_status_history_quote", "quote_id", "changed_at"),
    )
    quote_id: Mapped[uuid.UUID] = mapped_column(UUIDCol)
    from_status: Mapped[str | None] = mapped_column(String(20))
    to_status: Mapped[str] = mapped_column(String(20))
    version_id: Mapped[uuid.UUID | None] = mapped_column(UUIDCol)
    note: Mapped[str | None] = mapped_column(String(400))
    changed_by: Mapped[uuid.UUID] = mapped_column(UUIDCol)
    changed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ActualCost(TenantMixin, TimestampMixin, Base):
    """Coste real imputado a una obra, para el análisis de rentabilidad."""

    __tablename__ = "actual_costs"
    __extra_args__ = (
        tenant_fk("project_id", "projects", ondelete="CASCADE"),
        tenant_fk("resource_id", "resources"),
        tenant_fk("created_by", "users"),
        CheckConstraint(
            "category IN ('material','labor','machinery','consumable','transport','subcontract','indirect')",
            name="category_valid",
        ),
        CheckConstraint("quantity IS NULL OR quantity >= 0", name="quantity_non_negative"),
        Index("ix_actual_costs_project", "project_id", "cost_date"),
    )
    project_id: Mapped[uuid.UUID] = mapped_column(UUIDCol)
    resource_id: Mapped[uuid.UUID | None] = mapped_column(UUIDCol)
    category: Mapped[str] = mapped_column(String(20))
    description: Mapped[str] = mapped_column(String(300))
    cost_date: Mapped[date] = mapped_column(Date)
    quantity: Mapped[Decimal | None] = mapped_column(Numeric(18, 6))
    unit_cost: Mapped[Decimal | None] = mapped_column(Numeric(18, 6))
    amount: Mapped[Money]
    supplier: Mapped[str | None] = mapped_column(String(200))
    document_ref: Mapped[str | None] = mapped_column(String(120))
    created_by: Mapped[uuid.UUID] = mapped_column(UUIDCol)
