from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal
from typing import Annotated

from sqlalchemy import (
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    MetaData,
    Numeric,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import DeclarativeBase, Mapped, declared_attr, mapped_column

NAMING = {
    "ix": "ix_%(column_0_label)s",
    "uq": "uq_%(table_name)s_%(column_0_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
}

# Magnitudes: 6 decimales para unitarios/cantidades, 2 para importes monetarios.
Q6 = Annotated[Decimal, mapped_column(Numeric(18, 6))]
Money = Annotated[Decimal, mapped_column(Numeric(18, 2))]
Pct = Annotated[Decimal, mapped_column(Numeric(7, 4))]
Factor = Annotated[Decimal, mapped_column(Numeric(10, 6))]
UUIDCol = UUID(as_uuid=True)


class Base(DeclarativeBase):
    metadata = MetaData(naming_convention=NAMING)


class PkMixin:
    id: Mapped[uuid.UUID] = mapped_column(UUIDCol, primary_key=True, default=uuid.uuid4)


class TimestampMixin:
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class TenantMixin(PkMixin):
    """Tabla aislada por empresa. ``UNIQUE (company_id, id)`` permite claves foráneas compuestas
    que garantizan en base de datos que padre e hijo pertenecen a la misma empresa."""

    @declared_attr
    def company_id(cls) -> Mapped[uuid.UUID]:
        return mapped_column(UUIDCol, ForeignKey("companies.id", ondelete="CASCADE"), index=True, nullable=False)

    @declared_attr.directive
    def __table_args__(cls):
        extra = getattr(cls, "__extra_args__", ())
        return (UniqueConstraint("company_id", "id", name=f"uq_{cls.__tablename__}_company_id_id"), *extra)


def tenant_fk(column: str, target_table: str, ondelete: str | None = None, **kw) -> ForeignKeyConstraint:
    """FK compuesta (company_id, columna) -> (company_id, id) de la tabla destino."""
    return ForeignKeyConstraint(
        ["company_id", column], [f"{target_table}.company_id", f"{target_table}.id"],
        ondelete=ondelete, name=f"fk_{column}_{target_table}_same_company"[:63], **kw,
    )
