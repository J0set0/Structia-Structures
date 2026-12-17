"""Contexto de petición: usuario autenticado + sesión de base de datos acotada a su empresa (RLS)."""
from __future__ import annotations

import uuid
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field

from fastapi import Depends, Request
from sqlalchemy.orm import Session

from app.models import Role, User

from .config import get_settings
from .db import new_session
from .errors import Forbidden, Unauthorized
from .security import decode_token


@dataclass
class CurrentUser:
    id: uuid.UUID
    company_id: uuid.UUID
    email: str
    full_name: str
    role_id: uuid.UUID
    role_name: str
    permissions: frozenset[str] = field(default_factory=frozenset)


@dataclass
class Ctx:
    db: Session
    user: CurrentUser
    ip: str | None = None

    @property
    def company_id(self) -> uuid.UUID:
        return self.user.company_id

    def can(self, permission: str) -> bool:
        return permission in self.user.permissions

    def require(self, permission: str) -> None:
        if not self.can(permission):
            raise Forbidden("No tiene permiso para realizar esta acción", details={"permission": permission})


def client_ip(request: Request) -> str | None:
    """IP del cliente. Solo se confía en ``X-Forwarded-For`` para los saltos de proxy configurados
    (``FORWARDED_HOPS``): se toma la entrada añadida por el proxy propio, nunca la que envía el cliente."""
    hops = get_settings().forwarded_hops
    forwarded = request.headers.get("x-forwarded-for")
    if hops > 0 and forwarded:
        parts = [part.strip() for part in forwarded.split(",") if part.strip()]
        if parts:
            return parts[max(len(parts) - hops, 0)]
    return request.client.host if request.client else None


def load_current_user(db: Session, user_id: str, token_version: int) -> CurrentUser:
    user = db.get(User, uuid.UUID(user_id))
    if not user or not user.is_active or user.token_version != token_version:
        raise Unauthorized("La sesión ya no es válida")
    role = db.get(Role, user.role_id)
    return CurrentUser(
        id=user.id, company_id=user.company_id, email=user.email, full_name=user.full_name,
        role_id=user.role_id, role_name=role.name if role else "", permissions=frozenset(role.permissions if role else []),
    )


def get_ctx(request: Request) -> Iterator[Ctx]:
    header = request.headers.get("authorization", "")
    if not header.lower().startswith("bearer "):
        raise Unauthorized("Autenticación requerida")
    payload = decode_token(header[7:].strip(), "access")
    db = new_session(payload["cid"])
    try:
        user = load_current_user(db, payload["sub"], payload.get("tv", 0))
        yield Ctx(db=db, user=user, ip=client_ip(request))
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


def require(*permissions: str) -> Callable[..., Ctx]:
    """Dependencia que exige todos los permisos indicados."""

    def dependency(ctx: Ctx = Depends(get_ctx)) -> Ctx:
        for permission in permissions:
            ctx.require(permission)
        return ctx

    return dependency
