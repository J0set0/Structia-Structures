from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import select, text, update

from app.core.config import get_settings
from app.core.db import new_session, session_scope
from app.core.deps import Ctx, client_ip, get_ctx, load_current_user
from app.core.errors import Forbidden, Unauthorized, Unprocessable
from app.core.pagination import One
from app.core.ratelimit import get_limiter
from app.core.security import (
    create_access_token,
    create_refresh_token,
    decode_token,
    hash_password,
    new_reset_token,
    sha256_hex,
    validate_password_strength,
    verify_password,
)
from app.models import AuditLog, Company, PasswordResetToken, User
from app.services.mailer import send_mail

router = APIRouter(prefix="/auth", tags=["Autenticación"])
REFRESH_COOKIE = "structia_refresh"
# Hash de relleno para igualar tiempos cuando el usuario no existe (evita enumeración).
_DUMMY_HASH = hash_password("structia-dummy-password")


# En el acceso no se valida el dominio (solo la forma): debe aceptarse cualquier correo ya registrado.
LoginEmail = Field(min_length=3, max_length=200, pattern=r"^[^@\s]+@[^@\s]+$")


class LoginIn(BaseModel):
    email: str = LoginEmail
    password: str = Field(min_length=1, max_length=200)


class UserOut(BaseModel):
    id: uuid.UUID
    email: str
    full_name: str
    role: str
    permissions: list[str]
    company_id: uuid.UUID
    company_name: str


class TokenOut(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int
    user: UserOut


class ForgotIn(BaseModel):
    email: str = LoginEmail


class ResetIn(BaseModel):
    token: str = Field(min_length=20, max_length=200)
    password: str = Field(min_length=10, max_length=200)


class ChangePasswordIn(BaseModel):
    current_password: str
    new_password: str = Field(min_length=10, max_length=200)


class Message(BaseModel):
    message: str


def _set_refresh_cookie(response: Response, token: str) -> None:
    s = get_settings()
    response.set_cookie(
        REFRESH_COOKIE, token, max_age=s.refresh_token_days * 86400, httponly=True, secure=s.cookie_secure,
        samesite="strict", path="/api/v1/auth",
    )


def _user_out(db, user) -> UserOut:
    company = db.get(Company, user.company_id)
    return UserOut(id=user.id, email=user.email, full_name=user.full_name, role=user.role_name,
                   permissions=sorted(user.permissions), company_id=user.company_id,
                   company_name=company.name if company else "")


def _find_user(email: str) -> tuple[str, str] | None:
    with session_scope() as db:
        row = db.execute(text("SELECT user_id, company_id FROM auth_find_user(:e)"), {"e": email}).first()
    return (str(row[0]), str(row[1])) if row else None


def _require_ajax(request: Request) -> None:
    # Defensa CSRF para los endpoints que usan cookie: un formulario de otro origen no puede
    # añadir cabeceras personalizadas, y la cookie es SameSite=Strict.
    if request.headers.get("x-requested-with") != "XMLHttpRequest":
        raise Forbidden("Petición no permitida", code="CSRF_CHECK_FAILED")


@router.post("/login", response_model=One[TokenOut], summary="Iniciar sesión")
def login(body: LoginIn, request: Request, response: Response):
    s = get_settings()
    ip = client_ip(request) or "?"
    limiter = get_limiter()
    limiter.hit(f"login-ip:{ip}", s.auth_rate_limit_per_minute * 3)
    limiter.hit(f"login:{ip}:{body.email.lower()}", s.auth_rate_limit_per_minute)

    found = _find_user(body.email)
    if not found:
        verify_password(body.password, _DUMMY_HASH)
        raise Unauthorized("Correo o contraseña incorrectos", code="INVALID_CREDENTIALS")
    user_id, company_id = found
    with session_scope(company_id) as db:
        user = db.get(User, uuid.UUID(user_id))
        now = datetime.now(UTC)
        if user.locked_until and user.locked_until > now:
            raise Unauthorized("Cuenta bloqueada temporalmente por intentos fallidos", code="ACCOUNT_LOCKED")
        ok = verify_password(body.password, user.password_hash) and user.is_active
        if not ok:
            user.failed_attempts += 1
            locked = user.failed_attempts >= s.login_max_attempts
            if locked:
                user.locked_until = now + timedelta(minutes=s.login_lock_minutes)
                user.failed_attempts = 0
            db.add(AuditLog(company_id=user.company_id, user_id=user.id, user_name=user.full_name,
                            action="login_failed", entity="user", entity_id=str(user.id), ip=ip,
                            summary="Cuenta bloqueada" if locked else "Contraseña incorrecta"))
            db.commit()
            raise Unauthorized("Correo o contraseña incorrectos", code="INVALID_CREDENTIALS")
        user.failed_attempts = 0
        user.locked_until = None
        user.last_login_at = now
        db.add(AuditLog(company_id=user.company_id, user_id=user.id, user_name=user.full_name, action="login",
                        entity="user", entity_id=str(user.id), ip=ip))
        db.flush()
        current = load_current_user(db, user_id, user.token_version)
        out = TokenOut(
            access_token=create_access_token(user_id, company_id, user.token_version),
            expires_in=s.access_token_minutes * 60, user=_user_out(db, current),
        )
        _set_refresh_cookie(response, create_refresh_token(user_id, company_id, user.token_version))
    return {"data": out}


@router.post("/refresh", response_model=One[TokenOut], summary="Renovar el token de acceso")
def refresh(request: Request, response: Response):
    _require_ajax(request)
    token = request.cookies.get(REFRESH_COOKIE)
    if not token:
        raise Unauthorized("Sesión no iniciada")
    payload = decode_token(token, "refresh")
    s = get_settings()
    with session_scope(payload["cid"]) as db:
        current = load_current_user(db, payload["sub"], payload.get("tv", 0))
        out = TokenOut(
            access_token=create_access_token(payload["sub"], payload["cid"], payload.get("tv", 0)),
            expires_in=s.access_token_minutes * 60, user=_user_out(db, current),
        )
    _set_refresh_cookie(response, create_refresh_token(payload["sub"], payload["cid"], payload.get("tv", 0)))
    return {"data": out}


@router.post("/logout", response_model=One[Message], summary="Cerrar sesión")
def logout(request: Request, response: Response, all_devices: bool = False):
    _require_ajax(request)
    token = request.cookies.get(REFRESH_COOKIE)
    if token and all_devices:
        try:
            payload = decode_token(token, "refresh")
            with session_scope(payload["cid"]) as db:
                db.execute(update(User).where(User.id == uuid.UUID(payload["sub"]))
                           .values(token_version=User.token_version + 1))
        except Unauthorized:
            pass
    response.delete_cookie(REFRESH_COOKIE, path="/api/v1/auth")
    return {"data": {"message": "Sesión cerrada"}}


@router.get("/me", response_model=One[UserOut], summary="Usuario actual y permisos")
def me(ctx: Ctx = Depends(get_ctx)):
    return {"data": _user_out(ctx.db, ctx.user)}


@router.post("/forgot-password", response_model=One[Message], summary="Solicitar recuperación de contraseña")
def forgot_password(body: ForgotIn, request: Request):
    s = get_settings()
    get_limiter().hit(f"forgot:{client_ip(request)}", s.auth_rate_limit_per_minute)
    found = _find_user(body.email)
    if found:
        user_id, company_id = found
        with session_scope(company_id) as db:
            user = db.get(User, uuid.UUID(user_id))
            if user and user.is_active:
                token, token_hash = new_reset_token()
                db.add(PasswordResetToken(company_id=user.company_id, user_id=user.id, token_hash=token_hash,
                                          expires_at=datetime.now(UTC) + timedelta(hours=1)))
                link = f"{s.frontend_url.rstrip('/')}/restablecer?token={token}"
                send_mail(user.email, "STRUCTIA · Restablecer contraseña",
                          f"Hola {user.full_name}:\n\nPara restablecer su contraseña abra este enlace "
                          f"(válido 1 hora):\n{link}\n\nSi no lo ha solicitado, ignore este mensaje.")
    # Respuesta idéntica exista o no la cuenta.
    return {"data": {"message": "Si el correo existe, recibirá instrucciones para restablecer la contraseña."}}


@router.post("/reset-password", response_model=One[Message], summary="Restablecer contraseña con token")
def reset_password(body: ResetIn, request: Request):
    get_limiter().hit(f"reset:{client_ip(request)}", get_settings().auth_rate_limit_per_minute)
    validate_password_strength(body.password)
    with session_scope() as db:
        row = db.execute(text("SELECT token_id, user_id, company_id FROM auth_find_reset_token(:h)"),
                         {"h": sha256_hex(body.token.encode())}).first()
    if not row:
        raise Unprocessable("El enlace no es válido o ha caducado", code="INVALID_RESET_TOKEN")
    token_id, user_id, company_id = row
    db = new_session(str(company_id))
    try:
        token = db.get(PasswordResetToken, token_id, with_for_update=True)
        if not token or token.used_at is not None:
            raise Unprocessable("El enlace no es válido o ha caducado", code="INVALID_RESET_TOKEN")
        user = db.get(User, user_id)
        user.password_hash = hash_password(body.password)
        user.token_version += 1  # invalida todas las sesiones abiertas
        user.failed_attempts, user.locked_until = 0, None
        token.used_at = datetime.now(UTC)
        db.add(AuditLog(company_id=user.company_id, user_id=user.id, user_name=user.full_name,
                        action="password_reset", entity="user", entity_id=str(user.id), ip=client_ip(request)))
        db.commit()
    finally:
        db.close()
    return {"data": {"message": "Contraseña actualizada. Ya puede iniciar sesión."}}


@router.post("/change-password", response_model=One[TokenOut], summary="Cambiar la contraseña propia")
def change_password(body: ChangePasswordIn, response: Response, ctx: Ctx = Depends(get_ctx)):
    user = ctx.db.execute(select(User).where(User.id == ctx.user.id)).scalar_one()
    if not verify_password(body.current_password, user.password_hash):
        raise Unprocessable("La contraseña actual no es correcta", code="INVALID_CREDENTIALS")
    validate_password_strength(body.new_password)
    user.password_hash = hash_password(body.new_password)
    user.token_version += 1
    ctx.db.add(AuditLog(company_id=user.company_id, user_id=user.id, user_name=user.full_name,
                        action="password_change", entity="user", entity_id=str(user.id), ip=ctx.ip))
    ctx.db.flush()
    s = get_settings()
    _set_refresh_cookie(response, create_refresh_token(str(user.id), str(user.company_id), user.token_version))
    return {"data": TokenOut(
        access_token=create_access_token(str(user.id), str(user.company_id), user.token_version),
        expires_in=s.access_token_minutes * 60, user=_user_out(ctx.db, ctx.user),
    )}
