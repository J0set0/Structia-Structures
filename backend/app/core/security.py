from __future__ import annotations

import hashlib
import secrets
import uuid
from datetime import UTC, datetime, timedelta

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError

from .config import get_settings
from .errors import Unauthorized, Unprocessable

_hasher = PasswordHasher()
ALGORITHM = "HS256"


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return _hasher.verify(password_hash, password)
    except (VerificationError, InvalidHashError):
        return False


def validate_password_strength(password: str) -> None:
    if len(password) < 10:
        raise Unprocessable("La contraseña debe tener al menos 10 caracteres")
    if password.isdigit() or password.isalpha():
        raise Unprocessable("La contraseña debe combinar letras y números o símbolos")


def _encode(payload: dict, expires: timedelta) -> str:
    now = datetime.now(UTC)
    body = {**payload, "iat": now, "exp": now + expires, "jti": uuid.uuid4().hex}
    return jwt.encode(body, get_settings().secret_key, algorithm=ALGORITHM)


def create_access_token(user_id: str, company_id: str, token_version: int) -> str:
    s = get_settings()
    return _encode({"sub": user_id, "cid": company_id, "tv": token_version, "typ": "access"},
                   timedelta(minutes=s.access_token_minutes))


def create_refresh_token(user_id: str, company_id: str, token_version: int) -> str:
    s = get_settings()
    return _encode({"sub": user_id, "cid": company_id, "tv": token_version, "typ": "refresh"},
                   timedelta(days=s.refresh_token_days))


def decode_token(token: str, expected_type: str) -> dict:
    try:
        payload = jwt.decode(token, get_settings().secret_key, algorithms=[ALGORITHM])
    except jwt.ExpiredSignatureError as exc:
        raise Unauthorized("La sesión ha caducado", code="TOKEN_EXPIRED") from exc
    except jwt.PyJWTError as exc:
        raise Unauthorized("Token no válido") from exc
    if payload.get("typ") != expected_type:
        raise Unauthorized("Token no válido")
    return payload


def new_reset_token() -> tuple[str, str]:
    """Devuelve (token en claro para el enlace, hash SHA-256 que se persiste)."""
    token = secrets.token_urlsafe(40)
    return token, sha256_hex(token.encode())


def sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()
