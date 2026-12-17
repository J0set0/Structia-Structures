from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import (
    Boolean,
    DateTime,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from .base import Base, PkMixin, TenantMixin, TimestampMixin, UUIDCol, tenant_fk


class Company(PkMixin, TimestampMixin, Base):
    __tablename__ = "companies"
    name: Mapped[str] = mapped_column(String(200))
    legal_name: Mapped[str] = mapped_column(String(200))
    tax_id: Mapped[str | None] = mapped_column(String(30))
    address: Mapped[str | None] = mapped_column(Text)
    city: Mapped[str | None] = mapped_column(String(120))
    province: Mapped[str | None] = mapped_column(String(80))
    postal_code: Mapped[str | None] = mapped_column(String(12))
    phone: Mapped[str | None] = mapped_column(String(40))
    email: Mapped[str | None] = mapped_column(String(200))
    website: Mapped[str | None] = mapped_column(String(200))
    # Parámetros económicos y comerciales editables (ver app/services/settings.py).
    settings: Mapped[dict] = mapped_column(JSONB, default=dict, server_default="{}")
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")


class Role(TenantMixin, TimestampMixin, Base):
    __tablename__ = "roles"
    __extra_args__ = (UniqueConstraint("company_id", "name", name="uq_roles_company_name"),)
    name: Mapped[str] = mapped_column(String(80))
    description: Mapped[str | None] = mapped_column(String(300))
    permissions: Mapped[list] = mapped_column(JSONB, default=list, server_default="[]")
    is_system: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")


class User(TenantMixin, TimestampMixin, Base):
    __tablename__ = "users"
    __extra_args__ = (tenant_fk("role_id", "roles"), Index("uq_users_email_lower", text("lower(email)"), unique=True))
    role_id: Mapped[uuid.UUID] = mapped_column(UUIDCol)
    email: Mapped[str] = mapped_column(String(200))
    full_name: Mapped[str] = mapped_column(String(160))
    password_hash: Mapped[str] = mapped_column(String(300))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true")
    token_version: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    failed_attempts: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    locked_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class PasswordResetToken(TenantMixin, Base):
    __tablename__ = "password_reset_tokens"
    __extra_args__ = (tenant_fk("user_id", "users", ondelete="CASCADE"),)
    user_id: Mapped[uuid.UUID] = mapped_column(UUIDCol)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class AuditLog(TenantMixin, Base):
    __tablename__ = "audit_logs"
    __extra_args__ = (Index("ix_audit_logs_entity", "company_id", "entity", "entity_id"),
                      Index("ix_audit_logs_created", "company_id", "created_at"))
    user_id: Mapped[uuid.UUID | None] = mapped_column(UUIDCol)
    user_name: Mapped[str | None] = mapped_column(String(160))
    action: Mapped[str] = mapped_column(String(60))
    entity: Mapped[str] = mapped_column(String(60))
    entity_id: Mapped[str | None] = mapped_column(String(60))
    summary: Mapped[str | None] = mapped_column(String(400))
    changes: Mapped[dict | None] = mapped_column(JSONB)
    ip: Mapped[str | None] = mapped_column(String(60))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ImportJob(TenantMixin, Base):
    """Registro de importaciones Excel/CSV (asistente: subir -> mapear -> previsualizar -> confirmar)."""

    __tablename__ = "import_jobs"
    __extra_args__ = (tenant_fk("user_id", "users"),)
    user_id: Mapped[uuid.UUID] = mapped_column(UUIDCol)
    entity: Mapped[str] = mapped_column(String(40))
    filename: Mapped[str] = mapped_column(String(260))
    status: Mapped[str] = mapped_column(String(20), default="uploaded")  # uploaded | committed
    columns: Mapped[list] = mapped_column(JSONB, default=list)
    rows: Mapped[list] = mapped_column(JSONB, default=list)
    mapping: Mapped[dict | None] = mapped_column(JSONB)
    result: Mapped[dict | None] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    committed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
