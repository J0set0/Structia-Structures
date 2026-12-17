from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from .base import (
    Q6,
    Base,
    Factor,
    Money,
    Pct,
    TenantMixin,
    TimestampMixin,
    UUIDCol,
    tenant_fk,
)
from .masters import UNITS_SQL

RESPONSIBLE_SQL = "responsible IN ('livanza','client','subcontractor','pending','not_included')"
PCT_RANGE = "{0} >= 0 AND {0} <= 100"


class QuoteSequence(Base):
    """Numeración correlativa de presupuestos por empresa y año."""

    __tablename__ = "quote_sequences"
    company_id: Mapped[uuid.UUID] = mapped_column(UUIDCol, ForeignKey("companies.id", ondelete="CASCADE"), primary_key=True)
    year: Mapped[int] = mapped_column(Integer, primary_key=True)
    last_number: Mapped[int] = mapped_column(Integer, default=0)


class QuoteHeader(TenantMixin, TimestampMixin, Base):
    """Cabecera del presupuesto: identidad comercial y estado CRM. Lo económico vive en las versiones."""

    __tablename__ = "quote_headers"
    __extra_args__ = (
        tenant_fk("client_id", "clients"),
        tenant_fk("project_id", "projects"),
        tenant_fk("owner_id", "users"),
        tenant_fk("current_version_id", "quote_versions", use_alter=True),
        tenant_fk("accepted_version_id", "quote_versions", use_alter=True),
        UniqueConstraint("company_id", "number", name="uq_quote_headers_company_number"),
        CheckConstraint(
            "status IN ('draft','preparing','sent','pending','negotiation','accepted','rejected','expired')",
            name="status_valid",
        ),
        CheckConstraint("probability IS NULL OR (probability >= 0 AND probability <= 100)", name="probability_range"),
        CheckConstraint("status <> 'accepted' OR accepted_version_id IS NOT NULL", name="accepted_has_version"),
        Index("ix_quote_headers_company_status", "company_id", "status"),
        Index("ix_quote_headers_company_client", "company_id", "client_id"),
    )
    number: Mapped[str] = mapped_column(String(40))
    title: Mapped[str] = mapped_column(String(240))
    client_id: Mapped[uuid.UUID] = mapped_column(UUIDCol)
    project_id: Mapped[uuid.UUID | None] = mapped_column(UUIDCol)
    owner_id: Mapped[uuid.UUID] = mapped_column(UUIDCol)
    status: Mapped[str] = mapped_column(String(20), default="draft", server_default="draft")
    current_version_id: Mapped[uuid.UUID | None] = mapped_column(UUIDCol)
    accepted_version_id: Mapped[uuid.UUID | None] = mapped_column(UUIDCol)
    probability: Mapped[int | None] = mapped_column(Integer)
    expected_close: Mapped[date | None] = mapped_column(Date)
    next_action: Mapped[str | None] = mapped_column(String(300))
    next_action_at: Mapped[date | None] = mapped_column(Date)
    lost_reason: Mapped[str | None] = mapped_column(String(300))
    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")


class QuoteVersion(TenantMixin, TimestampMixin, Base):
    """Versión económica. Editable solo en ``draft``; al emitirse queda bloqueada por trigger."""

    __tablename__ = "quote_versions"
    __extra_args__ = (
        tenant_fk("quote_id", "quote_headers", ondelete="CASCADE"),
        tenant_fk("parent_version_id", "quote_versions"),
        tenant_fk("issued_by", "users"),
        tenant_fk("approved_by", "users"),
        UniqueConstraint("quote_id", "version_number", name="uq_quote_versions_quote_number"),
        CheckConstraint("status IN ('draft','issued','superseded','accepted')", name="status_valid"),
        CheckConstraint("mode IN ('quick_m2','custom','detailed','combined')", name="mode_valid"),
        CheckConstraint("offer_format IN ('global','detailed')", name="offer_format_valid"),
        CheckConstraint(
            "tax_mode IN ('iva_general','iva_reducido','inversion_sujeto_pasivo','exento','custom')", name="tax_mode_valid"
        ),
        CheckConstraint(PCT_RANGE.format("tax_rate"), name="tax_rate_range"),
        CheckConstraint(PCT_RANGE.format("discount_pct"), name="discount_pct_range"),
        CheckConstraint("discount_amount >= 0", name="discount_amount_non_negative"),
        CheckConstraint("target_margin_pct >= 0 AND target_margin_pct < 100", name="target_margin_range"),
        CheckConstraint("min_margin_pct >= 0 AND min_margin_pct < 100", name="min_margin_range"),
        CheckConstraint(PCT_RANGE.format("max_discount_pct"), name="max_discount_range"),
        CheckConstraint(PCT_RANGE.format("indirect_cost_pct"), name="indirect_cost_range"),
        CheckConstraint("approval_status IN ('not_required','required','approved')", name="approval_status_valid"),
        CheckConstraint(
            "status = 'draft' OR (issued_at IS NOT NULL AND snapshot IS NOT NULL AND snapshot_hash IS NOT NULL)",
            name="issued_has_snapshot",
        ),
        Index("ix_quote_versions_quote", "quote_id"),
    )
    quote_id: Mapped[uuid.UUID] = mapped_column(UUIDCol)
    version_number: Mapped[int] = mapped_column(Integer)
    parent_version_id: Mapped[uuid.UUID | None] = mapped_column(UUIDCol)
    status: Mapped[str] = mapped_column(String(12), default="draft", server_default="draft")
    mode: Mapped[str] = mapped_column(String(12), default="custom")
    offer_format: Mapped[str] = mapped_column(String(10), default="global")
    # Contexto de obra usado para resolver tarifas y coeficientes.
    price_date: Mapped[date] = mapped_column(Date)
    surface_m2: Mapped[Decimal | None] = mapped_column(Numeric(18, 6))
    floors: Mapped[int | None] = mapped_column(Integer)
    difficulty: Mapped[str | None] = mapped_column(String(20))
    province: Mapped[str | None] = mapped_column(String(80))
    # Condiciones económicas.
    discount_pct: Mapped[Pct] = mapped_column(default=Decimal("0"))
    discount_amount: Mapped[Money] = mapped_column(default=Decimal("0"))
    discount_note: Mapped[str | None] = mapped_column(String(300))
    tax_mode: Mapped[str] = mapped_column(String(30), default="iva_general")
    tax_rate: Mapped[Pct] = mapped_column(default=Decimal("21"))
    tax_validated: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    target_margin_pct: Mapped[Pct] = mapped_column(default=Decimal("0"))
    min_margin_pct: Mapped[Pct] = mapped_column(default=Decimal("0"))
    max_discount_pct: Mapped[Pct] = mapped_column(default=Decimal("0"))
    indirect_cost_pct: Mapped[Pct] = mapped_column(default=Decimal("0"))
    # Condiciones comerciales visibles en la oferta.
    validity_days: Mapped[int] = mapped_column(Integer, default=30)
    payment_terms: Mapped[str | None] = mapped_column(Text)
    execution_time: Mapped[str | None] = mapped_column(String(200))
    conditions: Mapped[str | None] = mapped_column(Text)
    exclusions: Mapped[str | None] = mapped_column(Text)
    notes_internal: Mapped[str | None] = mapped_column(Text)
    # Aprobación de descuentos / precio bajo mínimo.
    approval_status: Mapped[str] = mapped_column(String(14), default="not_required", server_default="not_required")
    approved_by: Mapped[uuid.UUID | None] = mapped_column(UUIDCol)
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    approval_note: Mapped[str | None] = mapped_column(String(400))
    approved_base: Mapped[Decimal | None] = mapped_column(Numeric(18, 2))
    # Concurrencia optimista: toda edición exige el valor vigente (cabecera If-Match).
    lock_version: Mapped[int] = mapped_column(Integer, default=1, server_default="1")
    # Emisión.
    issued_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    issued_by: Mapped[uuid.UUID | None] = mapped_column(UUIDCol)
    valid_until: Mapped[date | None] = mapped_column(Date)
    snapshot: Mapped[dict | None] = mapped_column(JSONB)
    snapshot_hash: Mapped[str | None] = mapped_column(String(64))


class QuoteChapter(TenantMixin, Base):
    __tablename__ = "quote_chapters"
    __extra_args__ = (tenant_fk("version_id", "quote_versions", ondelete="CASCADE"),
                      Index("ix_quote_chapters_version", "version_id", "position"))
    version_id: Mapped[uuid.UUID] = mapped_column(UUIDCol)
    position: Mapped[int] = mapped_column(Integer, default=0)
    code: Mapped[str] = mapped_column(String(20), default="")
    name: Mapped[str] = mapped_column(String(200))


class QuoteItem(TenantMixin, TimestampMixin, Base):
    __tablename__ = "quote_items"
    __extra_args__ = (
        tenant_fk("version_id", "quote_versions", ondelete="CASCADE"),
        tenant_fk("chapter_id", "quote_chapters", ondelete="CASCADE"),
        tenant_fk("catalog_item_id", "catalog_items"),
        tenant_fk("tariff_id", "price_tariffs"),
        CheckConstraint(UNITS_SQL, name="unit_valid"),
        CheckConstraint("quantity >= 0", name="quantity_non_negative"),
        CheckConstraint("base_unit_price IS NULL OR base_unit_price >= 0", name="price_non_negative"),
        CheckConstraint(
            "factor_volume > 0 AND factor_floors > 0 AND factor_difficulty > 0 AND factor_location > 0",
            name="factors_positive",
        ),
        CheckConstraint("extras_amount >= 0", name="extras_non_negative"),
        CheckConstraint(PCT_RANGE.format("discount_pct"), name="discount_pct_range"),
        CheckConstraint("discount_amount >= 0", name="discount_amount_non_negative"),
        CheckConstraint("manual_unit_cost IS NULL OR manual_unit_cost >= 0", name="manual_cost_non_negative"),
        CheckConstraint("estimated_unit_cost IS NULL OR estimated_unit_cost >= 0", name="estimated_cost_non_negative"),
        CheckConstraint("price_source IN ('tariff','manual')", name="price_source_valid"),
        CheckConstraint("tariff_status IN ('ok','expired','missing','manual')", name="tariff_status_valid"),
        Index("ix_quote_items_version", "version_id", "chapter_id", "position"),
    )
    version_id: Mapped[uuid.UUID] = mapped_column(UUIDCol)
    chapter_id: Mapped[uuid.UUID] = mapped_column(UUIDCol)
    position: Mapped[int] = mapped_column(Integer, default=0)
    catalog_item_id: Mapped[uuid.UUID | None] = mapped_column(UUIDCol)
    code: Mapped[str] = mapped_column(String(40), default="")
    description: Mapped[str] = mapped_column(Text)
    unit: Mapped[str] = mapped_column(String(4))
    quantity: Mapped[Q6] = mapped_column(default=Decimal("0"))
    measurement_note: Mapped[str | None] = mapped_column(Text)
    # Precio.
    price_source: Mapped[str] = mapped_column(String(8), default="manual")
    tariff_id: Mapped[uuid.UUID | None] = mapped_column(UUIDCol)
    tariff_status: Mapped[str] = mapped_column(String(8), default="manual")
    tariff_warning: Mapped[str | None] = mapped_column(String(400))
    base_unit_price: Mapped[Decimal | None] = mapped_column(Numeric(18, 6))
    factors_manual: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    factor_volume: Mapped[Factor] = mapped_column(default=Decimal("1"))
    factor_floors: Mapped[Factor] = mapped_column(default=Decimal("1"))
    factor_difficulty: Mapped[Factor] = mapped_column(default=Decimal("1"))
    factor_location: Mapped[Factor] = mapped_column(default=Decimal("1"))
    extras_amount: Mapped[Money] = mapped_column(default=Decimal("0"))
    extras_note: Mapped[str | None] = mapped_column(String(300))
    discount_pct: Mapped[Pct] = mapped_column(default=Decimal("0"))
    discount_amount: Mapped[Money] = mapped_column(default=Decimal("0"))
    # Control de duplicidades frente a la tarifa base.
    covers_codes: Mapped[list] = mapped_column(JSONB, default=list, server_default="[]")
    included_in_base: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    duplicate_ack: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    # Coste.
    manual_unit_cost: Mapped[Decimal | None] = mapped_column(Numeric(18, 6))
    estimated_unit_cost: Mapped[Decimal | None] = mapped_column(Numeric(18, 6))
    is_subcontract: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    notes: Mapped[str | None] = mapped_column(Text)


class ItemResource(TenantMixin, Base):
    """Recurso de una partida de presupuesto. Copia nombre, unidad y coste: los cambios
    posteriores en el maestro de recursos no alteran el presupuesto."""

    __tablename__ = "item_resources"
    __extra_args__ = (
        tenant_fk("version_id", "quote_versions", ondelete="CASCADE"),
        tenant_fk("item_id", "quote_items", ondelete="CASCADE"),
        tenant_fk("resource_id", "resources"),
        UniqueConstraint("item_id", "resource_id", name="uq_item_resources_item_resource"),
        CheckConstraint(UNITS_SQL, name="unit_valid"),
        CheckConstraint("quantity_per_unit >= 0", name="quantity_non_negative"),
        CheckConstraint("unit_cost >= 0", name="unit_cost_non_negative"),
        CheckConstraint("type IN ('material','labor','machinery','consumable','transport','subcontract')", name="type_valid"),
        Index("ix_item_resources_item", "item_id", "position"),
        Index("ix_item_resources_version", "version_id"),
    )
    version_id: Mapped[uuid.UUID] = mapped_column(UUIDCol)
    item_id: Mapped[uuid.UUID] = mapped_column(UUIDCol)
    resource_id: Mapped[uuid.UUID | None] = mapped_column(UUIDCol)
    position: Mapped[int] = mapped_column(Integer, default=0)
    code: Mapped[str] = mapped_column(String(40), default="")
    name: Mapped[str] = mapped_column(String(200))
    type: Mapped[str] = mapped_column(String(20))
    unit: Mapped[str] = mapped_column(String(4))
    quantity_per_unit: Mapped[Q6]
    unit_cost: Mapped[Q6]


class MaterialAssignment(TenantMixin, Base):
    """Responsable de aportación. ``item_id`` nulo = configuración global de la obra;
    con ``item_id`` = excepción de partida (prevalece).

    ``target``: ``*`` | ``type:<tipo de recurso>`` | ``resource:<id de item_resource>``.
    """

    __tablename__ = "material_assignments"
    __extra_args__ = (
        tenant_fk("version_id", "quote_versions", ondelete="CASCADE"),
        tenant_fk("item_id", "quote_items", ondelete="CASCADE"),
        CheckConstraint(RESPONSIBLE_SQL, name="responsible_valid"),
        CheckConstraint("item_id IS NOT NULL OR target NOT LIKE 'resource:%'", name="global_target_valid"),
        Index("uq_material_assignments_global", "version_id", "target", unique=True, postgresql_where=text("item_id IS NULL")),
        Index("uq_material_assignments_item", "item_id", "target", unique=True, postgresql_where=text("item_id IS NOT NULL")),
    )
    version_id: Mapped[uuid.UUID] = mapped_column(UUIDCol)
    item_id: Mapped[uuid.UUID | None] = mapped_column(UUIDCol)
    target: Mapped[str] = mapped_column(String(60))
    responsible: Mapped[str] = mapped_column(String(14))
    note: Mapped[str | None] = mapped_column(String(300))


class QuoteCalculation(TenantMixin, Base):
    """Último cálculo persistido de una versión (congelado al emitir)."""

    __tablename__ = "quote_calculations"
    __extra_args__ = (tenant_fk("version_id", "quote_versions", ondelete="CASCADE"),
                      UniqueConstraint("version_id", name="uq_quote_calculations_version"))
    version_id: Mapped[uuid.UUID] = mapped_column(UUIDCol)
    subtotal: Mapped[Money]
    discount_total: Mapped[Money]
    taxable_base: Mapped[Money]
    tax_amount: Mapped[Money]
    total: Mapped[Money]
    direct_cost: Mapped[Money]
    subcontract_cost: Mapped[Money]
    indirect_cost: Mapped[Money]
    total_cost: Mapped[Money]
    client_supplied_value: Mapped[Money]
    profit: Mapped[Money]
    margin_pct: Mapped[Decimal | None] = mapped_column(Numeric(9, 2))
    markup_pct: Mapped[Decimal | None] = mapped_column(Numeric(12, 2))
    target_price: Mapped[Money]
    min_price: Mapped[Money]
    cost_complete: Mapped[bool] = mapped_column(Boolean, default=True)
    blocking_count: Mapped[int] = mapped_column(Integer, default=0)
    detail: Mapped[dict] = mapped_column(JSONB, default=dict)
    calculated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class QuoteDocument(TenantMixin, Base):
    """PDF emitido. Inmutable (trigger): se conserva con su hash SHA-256."""

    __tablename__ = "quote_documents"
    __extra_args__ = (
        tenant_fk("version_id", "quote_versions"),
        tenant_fk("generated_by", "users"),
        UniqueConstraint("version_id", "kind", name="uq_quote_documents_version_kind"),
        CheckConstraint("kind IN ('offer_global','offer_detailed')", name="kind_valid"),
    )
    version_id: Mapped[uuid.UUID] = mapped_column(UUIDCol)
    kind: Mapped[str] = mapped_column(String(20))
    filename: Mapped[str] = mapped_column(String(200))
    content: Mapped[bytes] = mapped_column(LargeBinary, deferred=True)
    sha256: Mapped[str] = mapped_column(String(64))
    size_bytes: Mapped[int] = mapped_column(Integer)
    generated_by: Mapped[uuid.UUID] = mapped_column(UUIDCol)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class QuoteTemplate(TenantMixin, TimestampMixin, Base):
    __tablename__ = "quote_templates"
    __extra_args__ = (UniqueConstraint("company_id", "name", name="uq_quote_templates_company_name"),)
    name: Mapped[str] = mapped_column(String(160))
    description: Mapped[str | None] = mapped_column(String(400))
    content: Mapped[dict] = mapped_column(JSONB)
    created_by: Mapped[uuid.UUID | None] = mapped_column(UUIDCol)
