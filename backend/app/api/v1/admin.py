from __future__ import annotations

import uuid
from datetime import datetime

from fastapi import APIRouter, Depends, Query
from pydantic import EmailStr, Field
from sqlalchemy import func, select

from app.core.audit import audit, diff
from app.core.deps import Ctx, get_ctx, require
from app.core.errors import Conflict, Unprocessable
from app.core.pagination import One, Page, PageParams, Schema, apply_search, paginate
from app.core.permissions import ADMIN_ROLE, PERMISSIONS
from app.core.security import hash_password, validate_password_strength
from app.domain import enums
from app.domain.taxes import DEFAULT_RATES, TAX_MODE_LABELS
from app.models import AuditLog, Company, Role, User
from app.services.settings import CompanySettings, load_settings

from .common import get_or_404, patch

router = APIRouter(tags=["Configuración"])


# ------------------------------------------------------------------ metadatos
@router.get("/meta", summary="Enumeraciones y etiquetas del dominio")
def meta(ctx: Ctx = Depends(get_ctx)):
    return {"data": {
        "units": enums.UNIT_LABELS, "resource_types": enums.RESOURCE_TYPE_LABELS,
        "responsibles": enums.RESPONSIBLE_LABELS, "quote_statuses": enums.QUOTE_STATUS_LABELS,
        "quote_transitions": {k: sorted(v) for k, v in enums.QUOTE_TRANSITIONS.items()},
        "tax_modes": TAX_MODE_LABELS, "tax_default_rates": {k.value: str(v) for k, v in DEFAULT_RATES.items()},
        "difficulties": {"baja": "Baja", "media": "Media", "alta": "Alta", "muy_alta": "Muy alta"},
        "quote_modes": {"quick_m2": "Rápido por m²", "custom": "Personalizado", "detailed": "Detallado",
                        "combined": "Combinado"},
        "permissions": PERMISSIONS,
    }}


# ------------------------------------------------------------------ empresa
class CompanyIn(Schema):
    name: str = Field(min_length=1, max_length=200)
    legal_name: str = Field(min_length=1, max_length=200)
    tax_id: str | None = Field(None, max_length=30)
    address: str | None = None
    city: str | None = Field(None, max_length=120)
    province: str | None = Field(None, max_length=80)
    postal_code: str | None = Field(None, max_length=12)
    phone: str | None = Field(None, max_length=40)
    email: EmailStr | None = None
    website: str | None = Field(None, max_length=200)


class CompanyOut(CompanyIn):
    id: uuid.UUID
    email: str | None = None
    is_demo: bool
    settings: CompanySettings | None = Field(None, description="Parámetros económicos (settings.manage o costs.view)")


def _company_out(ctx: Ctx, company: Company) -> dict:
    data = {c.key: getattr(company, c.key) for c in Company.__table__.columns}
    data["settings"] = load_settings(company.settings) if (ctx.can("settings.manage") or ctx.can("costs.view")) else None
    return data


@router.get("/company", response_model=One[CompanyOut], summary="Datos de la empresa")
def get_company(ctx: Ctx = Depends(get_ctx)):
    return {"data": _company_out(ctx, ctx.db.get(Company, ctx.company_id))}


@router.patch("/company", response_model=One[CompanyOut], summary="Editar datos de la empresa")
def update_company(body: CompanyIn, ctx: Ctx = Depends(require("settings.manage"))):
    company = ctx.db.get(Company, ctx.company_id)
    patch(ctx, company, body.model_dump(), "company")
    return {"data": _company_out(ctx, company)}


@router.put("/company/settings", response_model=One[CompanyOut], summary="Parámetros económicos y comerciales",
            description="Márgenes objetivo y mínimo, límite de descuento, indirectos, fiscalidad por defecto y textos "
                        "de oferta. Solo afectan a presupuestos nuevos; las ofertas emitidas no cambian.")
def update_settings(body: CompanySettings, ctx: Ctx = Depends(require("settings.manage"))):
    if body.min_margin_pct > body.target_margin_pct:
        raise Unprocessable("El margen mínimo no puede superar al margen objetivo")
    company = ctx.db.get(Company, ctx.company_id)
    before = load_settings(company.settings).to_json()
    after = body.to_json()
    company.settings = after
    ctx.db.flush()
    changes = {k: [before.get(k), v] for k, v in after.items() if before.get(k) != v}
    if changes:
        audit(ctx, "update", "company_settings", company.id, "Parámetros de empresa", changes)
    return {"data": _company_out(ctx, company)}


# ------------------------------------------------------------------ roles
class RoleIn(Schema):
    name: str = Field(min_length=1, max_length=80)
    description: str | None = Field(None, max_length=300)
    permissions: list[str] = Field(default_factory=list)


class RoleOut(RoleIn):
    id: uuid.UUID
    is_system: bool
    users_count: int = 0


def _check_permissions(perms: list[str]) -> list[str]:
    unknown = sorted(set(perms) - set(PERMISSIONS))
    if unknown:
        raise Unprocessable("Permisos desconocidos: " + ", ".join(unknown))
    return sorted(set(perms))


def _role_out(ctx: Ctx, role: Role) -> dict:
    count = ctx.db.execute(select(func.count()).select_from(User).where(User.role_id == role.id)).scalar_one()
    return {"id": role.id, "name": role.name, "description": role.description, "permissions": role.permissions,
            "is_system": role.is_system, "users_count": count}


@router.get("/roles", response_model=One[list[RoleOut]], summary="Roles y permisos")
def list_roles(ctx: Ctx = Depends(require("users.manage"))):
    return {"data": [_role_out(ctx, r) for r in ctx.db.execute(select(Role).order_by(Role.name)).scalars()]}


@router.post("/roles", response_model=One[RoleOut], status_code=201, summary="Crear rol")
def create_role(body: RoleIn, ctx: Ctx = Depends(require("users.manage"))):
    role = Role(company_id=ctx.company_id, name=body.name, description=body.description,
                permissions=_check_permissions(body.permissions))
    ctx.db.add(role)
    ctx.db.flush()
    audit(ctx, "create", "role", role.id, role.name, {"permissions": role.permissions})
    return {"data": _role_out(ctx, role)}


def _admins_left(ctx: Ctx, excluding_role: uuid.UUID | None = None, excluding_user: uuid.UUID | None = None) -> int:
    """Usuarios activos que conservarían users.manage (evita dejar la empresa sin administrador)."""
    count = 0
    for user, role in ctx.db.execute(select(User, Role).join(Role, Role.id == User.role_id).where(User.is_active)).all():
        if user.id == excluding_user or role.id == excluding_role:
            continue
        if "users.manage" in role.permissions:
            count += 1
    return count


@router.patch("/roles/{role_id}", response_model=One[RoleOut], summary="Editar rol")
def update_role(role_id: uuid.UUID, body: RoleIn, ctx: Ctx = Depends(require("users.manage"))):
    role = get_or_404(ctx, Role, role_id, "Rol")
    perms = _check_permissions(body.permissions)
    if role.is_system and (body.name != role.name or (role.name == ADMIN_ROLE and set(perms) != set(role.permissions))):
        # Los roles de sistema conservan su nombre y el de administración todos sus permisos:
        # así siempre existe un rol capaz de deshacer un cambio de permisos erróneo.
        raise Conflict("Los roles de sistema no se pueden renombrar y el rol Administrador conserva todos sus permisos; "
                       "crea un rol nuevo para personalizarlo", code="SYSTEM_ROLE")
    if "users.manage" in role.permissions and "users.manage" not in perms and _admins_left(ctx, excluding_role=role.id) == 0:
        raise Conflict("Debe quedar al menos un usuario con permiso para gestionar usuarios", code="LAST_ADMIN")
    changes = diff(role, {"name": body.name, "description": body.description, "permissions": perms})
    role.name, role.description, role.permissions = body.name, body.description, perms
    ctx.db.flush()
    if changes:
        audit(ctx, "update", "role", role.id, role.name, changes)
    return {"data": _role_out(ctx, role)}


@router.delete("/roles/{role_id}", status_code=204, summary="Eliminar rol sin usuarios")
def delete_role(role_id: uuid.UUID, ctx: Ctx = Depends(require("users.manage"))):
    role = get_or_404(ctx, Role, role_id, "Rol")
    if role.is_system:
        raise Conflict("Los roles de sistema no se pueden eliminar", code="SYSTEM_ROLE")
    if ctx.db.execute(select(func.count()).select_from(User).where(User.role_id == role.id)).scalar_one():
        raise Conflict("El rol tiene usuarios asignados", code="IN_USE")
    ctx.db.delete(role)
    audit(ctx, "delete", "role", role.id, role.name)


# ------------------------------------------------------------------ usuarios
class UserIn(Schema):
    email: EmailStr
    full_name: str = Field(min_length=1, max_length=160)
    role_id: uuid.UUID
    password: str = Field(min_length=10, max_length=200)
    is_active: bool = True


class UserPatch(Schema):
    full_name: str | None = Field(None, min_length=1, max_length=160)
    role_id: uuid.UUID | None = None
    password: str | None = Field(None, min_length=10, max_length=200)
    is_active: bool | None = None


class UserRow(Schema):
    id: uuid.UUID
    email: str
    full_name: str
    role_id: uuid.UUID
    role_name: str | None = None
    is_active: bool
    last_login_at: datetime | None
    created_at: datetime


def _user_out(ctx: Ctx, user: User) -> dict:
    role = ctx.db.get(Role, user.role_id)
    return {"id": user.id, "email": user.email, "full_name": user.full_name, "role_id": user.role_id,
            "role_name": role.name if role else None, "is_active": user.is_active,
            "last_login_at": user.last_login_at, "created_at": user.created_at}


@router.get("/users", response_model=One[list[UserRow]], summary="Usuarios de la empresa")
def list_users(ctx: Ctx = Depends(require("users.manage"))):
    return {"data": [_user_out(ctx, u) for u in ctx.db.execute(select(User).order_by(User.full_name)).scalars()]}


@router.get("/users/directory", response_model=One[list[dict]], summary="Directorio mínimo (id y nombre) para asignaciones")
def directory(ctx: Ctx = Depends(get_ctx)):
    rows = ctx.db.execute(select(User.id, User.full_name).where(User.is_active).order_by(User.full_name)).all()
    return {"data": [{"id": str(r[0]), "full_name": r[1]} for r in rows]}


@router.post("/users", response_model=One[UserRow], status_code=201, summary="Crear usuario")
def create_user(body: UserIn, ctx: Ctx = Depends(require("users.manage"))):
    get_or_404(ctx, Role, body.role_id, "Rol")
    validate_password_strength(body.password)
    if ctx.db.execute(select(User.id).where(func.lower(User.email) == body.email.lower())).first():
        raise Conflict("Ya existe un usuario con ese correo electrónico", code="DUPLICATE_EMAIL")
    user = User(company_id=ctx.company_id, email=body.email.lower(), full_name=body.full_name, role_id=body.role_id,
                password_hash=hash_password(body.password), is_active=body.is_active)
    ctx.db.add(user)
    ctx.db.flush()
    audit(ctx, "create", "user", user.id, user.email)
    return {"data": _user_out(ctx, user)}


@router.patch("/users/{user_id}", response_model=One[UserRow], summary="Editar usuario")
def update_user(user_id: uuid.UUID, body: UserPatch, ctx: Ctx = Depends(require("users.manage"))):
    user = get_or_404(ctx, User, user_id, "Usuario")
    data = {k: v for k, v in body.model_dump(exclude_unset=True).items() if v is not None}
    losing_admin = False
    if "role_id" in data and data["role_id"] != user.role_id:
        new_role = get_or_404(ctx, Role, data["role_id"], "Rol")
        losing_admin = "users.manage" not in new_role.permissions
    if data.get("is_active") is False:
        losing_admin = True
    if losing_admin and _admins_left(ctx, excluding_user=user.id) == 0:
        raise Conflict("Debe quedar al menos un usuario activo con permiso para gestionar usuarios", code="LAST_ADMIN")
    if "password" in data:
        validate_password_strength(data["password"])
        user.password_hash = hash_password(data.pop("password"))
        user.token_version += 1
        audit(ctx, "password_set", "user", user.id, user.email)
    if "is_active" in data and not data["is_active"]:
        user.token_version += 1  # cierra sus sesiones
    changes = diff(user, data)
    for key, value in data.items():
        setattr(user, key, value)
    ctx.db.flush()
    if changes:
        audit(ctx, "update", "user", user.id, user.email, changes)
    return {"data": _user_out(ctx, user)}


# ------------------------------------------------------------------ auditoría
class AuditOut(Schema):
    id: uuid.UUID
    user_name: str | None
    action: str
    entity: str
    entity_id: str | None
    summary: str | None
    changes: dict | None
    ip: str | None
    created_at: datetime


@router.get("/audit-logs", response_model=Page[AuditOut], summary="Registro de auditoría")
def audit_logs(params: PageParams = Depends(), ctx: Ctx = Depends(require("audit.view")),
               entity: str | None = Query(None, max_length=60), entity_id: str | None = Query(None, max_length=60),
               action: str | None = Query(None, max_length=60)):
    stmt = apply_search(select(AuditLog), params.q, [AuditLog.summary, AuditLog.user_name, AuditLog.entity])
    if entity:
        stmt = stmt.where(AuditLog.entity == entity)
    if entity_id:
        stmt = stmt.where(AuditLog.entity_id == entity_id)
    if action:
        stmt = stmt.where(AuditLog.action == action)
    rows, meta = paginate(ctx.db, stmt, params, {"created_at": AuditLog.created_at}, "-created_at")
    return {"data": rows, "meta": meta}
