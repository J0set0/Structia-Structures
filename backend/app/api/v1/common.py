from __future__ import annotations

import uuid
from typing import Any

from app.core.audit import audit, diff
from app.core.deps import Ctx
from app.core.errors import NotFound


def get_or_404(ctx: Ctx, model: type, obj_id: uuid.UUID, label: str = "Registro", lock: bool = False) -> Any:
    obj = ctx.db.get(model, obj_id, with_for_update=lock)
    # RLS ya impide ver otras empresas; la comprobación explícita es una segunda barrera.
    if obj is None or getattr(obj, "company_id", ctx.company_id) != ctx.company_id:
        raise NotFound(f"{label} no encontrado")
    return obj


def create(ctx: Ctx, model: type, data: dict, entity: str, summary_field: str = "name") -> Any:
    obj = model(company_id=ctx.company_id, **data)
    ctx.db.add(obj)
    ctx.db.flush()
    ctx.db.refresh(obj)  # devuelve los valores normalizados por la base de datos (escala NUMERIC, fechas)
    audit(ctx, "create", entity, obj.id, str(data.get(summary_field) or ""))
    return obj


def patch(ctx: Ctx, obj: Any, data: dict, entity: str, summary_field: str = "name") -> Any:
    changes = diff(obj, data)
    if changes:
        for key, value in data.items():
            setattr(obj, key, value)
        ctx.db.flush()
        ctx.db.refresh(obj)
        audit(ctx, "update", entity, obj.id, str(getattr(obj, summary_field, "") or ""), changes)
    return obj
