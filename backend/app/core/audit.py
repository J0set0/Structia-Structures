from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Any

from app.models import AuditLog

from .deps import Ctx

SENSITIVE = {"password", "password_hash", "token", "content"}


def _plain(value: Any) -> Any:
    if isinstance(value, Decimal | uuid.UUID):
        return str(value)
    if isinstance(value, datetime | date):
        return value.isoformat()
    if isinstance(value, dict):
        return {k: _plain(v) for k, v in value.items() if k not in SENSITIVE}
    if isinstance(value, list | tuple | set):
        return [_plain(v) for v in value]
    return value


def diff(obj: Any, data: dict) -> dict:
    """Cambios {campo: [antes, después]} que se aplicarían a ``obj`` con ``data``."""
    changes = {}
    for key, new in data.items():
        if key in SENSITIVE:
            continue
        old = getattr(obj, key, None)
        if old != new:
            changes[key] = [_plain(old), _plain(new)]
    return changes


def audit(ctx: Ctx, action: str, entity: str, entity_id: Any = None, summary: str | None = None,
          changes: dict | None = None) -> None:
    ctx.db.add(AuditLog(
        company_id=ctx.company_id, user_id=ctx.user.id, user_name=ctx.user.full_name, action=action, entity=entity,
        entity_id=str(entity_id) if entity_id else None, summary=(summary or "")[:400] or None,
        changes=_plain(changes) if changes else None, ip=ctx.ip,
    ))
