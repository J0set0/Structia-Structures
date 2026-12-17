"""Paginación, ordenación y respuestas normalizadas."""
from __future__ import annotations

import math
from typing import Any, Generic, TypeVar

from fastapi import Query
from pydantic import BaseModel, ConfigDict
from sqlalchemy import Select, func, or_, select
from sqlalchemy.orm import Session

from .errors import Unprocessable

T = TypeVar("T")


class Schema(BaseModel):
    model_config = ConfigDict(from_attributes=True, str_strip_whitespace=True)


class Meta(BaseModel):
    page: int
    page_size: int
    total: int
    pages: int


class Page(BaseModel, Generic[T]):
    data: list[T]
    meta: Meta


class One(BaseModel, Generic[T]):
    data: T


class PageParams:
    def __init__(
        self,
        page: int = Query(1, ge=1, description="Página (desde 1)"),
        page_size: int = Query(25, ge=1, le=500, description="Elementos por página"),
        sort: str | None = Query(None, description="Campo de ordenación; prefijo «-» para descendente"),
        q: str | None = Query(None, max_length=120, description="Búsqueda de texto"),
    ):
        self.page, self.page_size, self.sort, self.q = page, page_size, sort, (q or "").strip() or None


def apply_search(stmt: Select, q: str | None, columns: list) -> Select:
    if not q or not columns:
        return stmt
    pattern = f"%{q.replace('%', r'\%').replace('_', r'\_')}%"
    return stmt.where(or_(*[c.ilike(pattern) for c in columns]))


def paginate(db: Session, stmt: Select, params: PageParams, sort_map: dict[str, Any], default_sort: str,
             scalars: bool = True) -> tuple[list, Meta]:
    sort = params.sort or default_sort
    desc = sort.startswith("-")
    key = sort.lstrip("-")
    if key not in sort_map:
        raise Unprocessable(f"Ordenación no admitida: {key}", details={"allowed": sorted(sort_map)})
    column = sort_map[key]
    total = db.execute(select(func.count()).select_from(stmt.order_by(None).subquery())).scalar_one()
    stmt = stmt.order_by(column.desc().nulls_last() if desc else column.asc().nulls_last())
    stmt = stmt.limit(params.page_size).offset((params.page - 1) * params.page_size)
    result = db.execute(stmt)
    rows = list(result.scalars().all()) if scalars else list(result.all())
    meta = Meta(page=params.page, page_size=params.page_size, total=total,
                pages=max(1, math.ceil(total / params.page_size)))
    return rows, meta
