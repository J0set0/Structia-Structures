from __future__ import annotations

import uuid
from datetime import date
from decimal import Decimal

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from .base import Q6, Base, Factor, TenantMixin, TimestampMixin, UUIDCol, tenant_fk

UNITS_SQL = "unit IN ('m2','m3','kg','ml','ud','h')"


class Client(TenantMixin, TimestampMixin, Base):
    __tablename__ = "clients"
    __extra_args__ = (
        Index("uq_clients_company_tax_id", "company_id", "tax_id", unique=True, postgresql_where=text("tax_id IS NOT NULL")),
        Index("ix_clients_company_name", "company_id", "name"),
    )
    name: Mapped[str] = mapped_column(String(200))
    legal_name: Mapped[str | None] = mapped_column(String(200))
    tax_id: Mapped[str | None] = mapped_column(String(30))
    email: Mapped[str | None] = mapped_column(String(200))
    phone: Mapped[str | None] = mapped_column(String(40))
    address: Mapped[str | None] = mapped_column(Text)
    city: Mapped[str | None] = mapped_column(String(120))
    province: Mapped[str | None] = mapped_column(String(80))
    postal_code: Mapped[str | None] = mapped_column(String(12))
    payment_terms: Mapped[str | None] = mapped_column(String(300))
    notes: Mapped[str | None] = mapped_column(Text)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true")
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")


class ClientContact(TenantMixin, TimestampMixin, Base):
    __tablename__ = "client_contacts"
    __extra_args__ = (tenant_fk("client_id", "clients", ondelete="CASCADE"), Index("ix_client_contacts_client", "client_id"))
    client_id: Mapped[uuid.UUID] = mapped_column(UUIDCol)
    name: Mapped[str] = mapped_column(String(160))
    position: Mapped[str | None] = mapped_column(String(120))
    email: Mapped[str | None] = mapped_column(String(200))
    phone: Mapped[str | None] = mapped_column(String(40))
    is_primary: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")


class Project(TenantMixin, TimestampMixin, Base):
    """Obra."""

    __tablename__ = "projects"
    __extra_args__ = (
        tenant_fk("client_id", "clients"),
        tenant_fk("awarded_version_id", "quote_versions", use_alter=True),
        UniqueConstraint("company_id", "code", name="uq_projects_company_code"),
        CheckConstraint("surface_m2 IS NULL OR surface_m2 >= 0", name="surface_non_negative"),
        CheckConstraint("floors_above IS NULL OR floors_above >= 0", name="floors_above_non_negative"),
        CheckConstraint("floors_below IS NULL OR floors_below >= 0", name="floors_below_non_negative"),
        CheckConstraint("difficulty IS NULL OR difficulty IN ('baja','media','alta','muy_alta')", name="difficulty_valid"),
        CheckConstraint("status IN ('prospect','quoting','won','in_progress','finished','lost')", name="status_valid"),
        Index("ix_projects_company_client", "company_id", "client_id"),
    )
    client_id: Mapped[uuid.UUID] = mapped_column(UUIDCol)
    code: Mapped[str] = mapped_column(String(40))
    name: Mapped[str] = mapped_column(String(200))
    address: Mapped[str | None] = mapped_column(Text)
    city: Mapped[str | None] = mapped_column(String(120))
    province: Mapped[str | None] = mapped_column(String(80))
    surface_m2: Mapped[Decimal | None] = mapped_column(Numeric(18, 6))
    floors_above: Mapped[int | None] = mapped_column(Integer)
    floors_below: Mapped[int | None] = mapped_column(Integer)
    typology: Mapped[str | None] = mapped_column(String(80))
    difficulty: Mapped[str | None] = mapped_column(String(20))
    status: Mapped[str] = mapped_column(String(20), default="prospect", server_default="prospect")
    start_date: Mapped[date | None] = mapped_column(Date)
    end_date: Mapped[date | None] = mapped_column(Date)
    notes: Mapped[str | None] = mapped_column(Text)
    awarded_version_id: Mapped[uuid.UUID | None] = mapped_column(UUIDCol)
    contract_amount: Mapped[Decimal | None] = mapped_column(Numeric(18, 2))
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")


class Resource(TenantMixin, TimestampMixin, Base):
    __tablename__ = "resources"
    __extra_args__ = (
        UniqueConstraint("company_id", "code", name="uq_resources_company_code"),
        CheckConstraint(UNITS_SQL, name="unit_valid"),
        CheckConstraint("unit_cost >= 0", name="unit_cost_non_negative"),
        CheckConstraint("type IN ('material','labor','machinery','consumable','transport','subcontract')", name="type_valid"),
        Index("ix_resources_company_type", "company_id", "type"),
    )
    code: Mapped[str] = mapped_column(String(40))
    name: Mapped[str] = mapped_column(String(200))
    type: Mapped[str] = mapped_column(String(20))
    unit: Mapped[str] = mapped_column(String(4))
    unit_cost: Mapped[Q6]
    supplier: Mapped[str | None] = mapped_column(String(200))
    notes: Mapped[str | None] = mapped_column(Text)
    cost_updated_on: Mapped[date | None] = mapped_column(Date)
    pending_validation: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true")
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")


class CatalogItem(TenantMixin, TimestampMixin, Base):
    """Partida estándar del catálogo."""

    __tablename__ = "catalog_items"
    __extra_args__ = (
        UniqueConstraint("company_id", "code", name="uq_catalog_items_company_code"),
        CheckConstraint(UNITS_SQL, name="unit_valid"),
        Index("ix_catalog_items_company_category", "company_id", "category"),
    )
    code: Mapped[str] = mapped_column(String(40))
    category: Mapped[str] = mapped_column(String(60))
    name: Mapped[str] = mapped_column(String(200))
    description: Mapped[str | None] = mapped_column(Text)
    unit: Mapped[str] = mapped_column(String(4))
    # Códigos de partidas cuyo trabajo queda cubierto por esta (p. ej. estructura completa €/m²).
    covers_codes: Mapped[list] = mapped_column(JSONB, default=list, server_default="[]")
    is_subcontract: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true")
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")


class CatalogItemResource(TenantMixin, Base):
    """Descomposición estándar: cantidad de recurso por unidad de partida."""

    __tablename__ = "catalog_item_resources"
    __extra_args__ = (
        tenant_fk("catalog_item_id", "catalog_items", ondelete="CASCADE"),
        tenant_fk("resource_id", "resources"),
        UniqueConstraint("catalog_item_id", "resource_id", name="uq_catalog_item_resources_item_resource"),
        CheckConstraint("quantity_per_unit >= 0", name="quantity_non_negative"),
    )
    catalog_item_id: Mapped[uuid.UUID] = mapped_column(UUIDCol, index=True)
    resource_id: Mapped[uuid.UUID] = mapped_column(UUIDCol)
    quantity_per_unit: Mapped[Q6]


class PriceTariff(TenantMixin, TimestampMixin, Base):
    """Precio de venta de una partida de catálogo en un ámbito y periodo de vigencia.

    Las tarifas no se sobrescriben: un cambio de precio crea una fila nueva y cierra la
    vigencia de la anterior (``superseded_by_id``), conservando el historial.
    """

    __tablename__ = "price_tariffs"
    __extra_args__ = (
        tenant_fk("catalog_item_id", "catalog_items"),
        tenant_fk("client_id", "clients"),
        tenant_fk("project_id", "projects"),
        tenant_fk("superseded_by_id", "price_tariffs"),
        CheckConstraint("scope IN ('general','province','client','project')", name="scope_valid"),
        CheckConstraint("base_price >= 0", name="base_price_non_negative"),
        CheckConstraint("estimated_cost IS NULL OR estimated_cost >= 0", name="estimated_cost_non_negative"),
        CheckConstraint("valid_to IS NULL OR valid_to >= valid_from", name="validity_range"),
        CheckConstraint(
            "(scope = 'general' AND client_id IS NULL AND project_id IS NULL AND province IS NULL) OR "
            "(scope = 'province' AND province IS NOT NULL AND client_id IS NULL AND project_id IS NULL) OR "
            "(scope = 'client' AND client_id IS NOT NULL AND project_id IS NULL) OR "
            "(scope = 'project' AND project_id IS NOT NULL)",
            name="scope_target_consistent",
        ),
        Index("ix_price_tariffs_lookup", "company_id", "catalog_item_id", "scope", "valid_from"),
    )
    catalog_item_id: Mapped[uuid.UUID] = mapped_column(UUIDCol)
    name: Mapped[str] = mapped_column(String(200))
    scope: Mapped[str] = mapped_column(String(12))
    province: Mapped[str | None] = mapped_column(String(80))
    client_id: Mapped[uuid.UUID | None] = mapped_column(UUIDCol)
    project_id: Mapped[uuid.UUID | None] = mapped_column(UUIDCol)
    base_price: Mapped[Q6]
    estimated_cost: Mapped[Decimal | None] = mapped_column(Numeric(18, 6))
    valid_from: Mapped[date] = mapped_column(Date)
    valid_to: Mapped[date | None] = mapped_column(Date)
    superseded_by_id: Mapped[uuid.UUID | None] = mapped_column(UUIDCol)
    pending_validation: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true")
    notes: Mapped[str | None] = mapped_column(Text)
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")


class TariffRule(TenantMixin, TimestampMixin, Base):
    """Coeficiente de ajuste. ``tariff_id`` nulo = regla global de la empresa."""

    __tablename__ = "tariff_rules"
    __extra_args__ = (
        tenant_fk("tariff_id", "price_tariffs", ondelete="CASCADE"),
        CheckConstraint("factor_type IN ('volume','floors','difficulty','location')", name="factor_type_valid"),
        CheckConstraint("factor > 0", name="factor_positive"),
        CheckConstraint("min_value IS NULL OR max_value IS NULL OR max_value > min_value", name="range_valid"),
        CheckConstraint(
            "(factor_type IN ('volume','floors') AND match_value IS NULL) OR "
            "(factor_type IN ('difficulty','location') AND match_value IS NOT NULL)",
            name="condition_consistent",
        ),
        Index("ix_tariff_rules_company_type", "company_id", "factor_type"),
    )
    tariff_id: Mapped[uuid.UUID | None] = mapped_column(UUIDCol)
    factor_type: Mapped[str] = mapped_column(String(12))
    label: Mapped[str] = mapped_column(String(160), default="")
    min_value: Mapped[Decimal | None] = mapped_column(Numeric(18, 6))  # inclusive
    max_value: Mapped[Decimal | None] = mapped_column(Numeric(18, 6))  # exclusivo
    match_value: Mapped[str | None] = mapped_column(String(80))
    factor: Mapped[Factor]
    pending_validation: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true")
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
