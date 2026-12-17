from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import APIRouter, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text

from app.api.v1 import (
    admin,
    auth,
    catalog,
    clients,
    crm,
    imports,
    projects,
    quotes,
    reports,
    resources,
    tariffs,
)
from app.core.config import get_settings
from app.core.db import get_engine
from app.core.deps import client_ip
from app.core.errors import TooManyRequests, error_body, register_error_handlers
from app.core.ratelimit import get_limiter

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
log = logging.getLogger("structia")

DESCRIPTION = """
API de **STRUCTIA STRUCTURES**: presupuestación de estructuras de hormigón.

* Todas las rutas (salvo autenticación y salud) exigen `Authorization: Bearer <token>`.
* Respuestas normalizadas: `{"data": ...}` y, en listados, `{"data": [...], "meta": {...}}`.
* Errores: `{"error": {"code", "message", "details"}}`.
* Importes y cantidades viajan como **cadenas decimales** para no perder precisión.
* Las ediciones de una versión de presupuesto exigen la cabecera `If-Match` con su `lock_version`.
"""


def _check_db_role(settings) -> None:
    """La aplicación no debe conectarse con un rol capaz de saltarse RLS."""
    try:
        with get_engine().connect() as conn:
            bypass = conn.execute(text(
                "SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user")).scalar()
    except Exception as exc:  # pragma: no cover
        log.warning("No se pudo verificar el rol de base de datos: %s", exc)
        return
    if bypass:
        message = ("El rol de base de datos de la aplicación puede saltarse RLS (superusuario o BYPASSRLS). "
                   "Use el rol «structia_app» en DATABASE_URL.")
        if settings.is_production:
            raise RuntimeError(message)
        log.warning(message)


@asynccontextmanager
async def lifespan(app: FastAPI):
    _check_db_role(get_settings())
    yield


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title="STRUCTIA STRUCTURES API", version="1.0.0", description=DESCRIPTION, lifespan=lifespan,
        docs_url="/api/docs", redoc_url=None, openapi_url="/api/openapi.json",
    )
    register_error_handlers(app)
    app.add_middleware(
        CORSMiddleware, allow_origins=settings.cors_origin_list, allow_credentials=True,
        allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE"],
        allow_headers=["Authorization", "Content-Type", "If-Match", "X-Requested-With"],
        expose_headers=["Content-Disposition", "X-Document-SHA256"],
    )

    @app.middleware("http")
    async def security_and_limits(request: Request, call_next):
        if request.url.path.startswith("/api/v1"):
            try:
                get_limiter().hit(f"ip:{client_ip(request)}", settings.rate_limit_per_minute)
            except TooManyRequests as exc:
                return JSONResponse(error_body(exc.code, exc.message), status_code=429, headers={"Retry-After": "60"})
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "no-referrer")
        if request.url.path.startswith("/api/v1"):
            response.headers.setdefault("Cache-Control", "no-store")
        if settings.cookie_secure:
            response.headers.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
        return response

    v1 = APIRouter(prefix="/api/v1")
    for module in (auth, admin, clients, projects, resources, catalog, tariffs, quotes, crm, reports, imports):
        v1.include_router(module.router)
    app.include_router(v1)

    @app.get("/api/health", tags=["Sistema"], summary="Comprobación de salud")
    def health():
        with get_engine().connect() as conn:
            conn.execute(text("SELECT 1"))
        return {"status": "ok"}

    return app


app = create_app()
