from __future__ import annotations

from functools import lru_cache

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

INSECURE_SECRET = "dev-only-secret-change-me-dev-only-secret-change-me"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    environment: str = "development"  # development | test | production
    secret_key: str = INSECURE_SECRET
    # Conexión de la aplicación: rol SIN privilegios de propietario, sujeto a RLS.
    database_url: str = "postgresql+psycopg://structia_app:structia_app@127.0.0.1:5432/structia"
    # Conexión de administración: solo migraciones, datos iniciales y funciones de autenticación.
    database_admin_url: str = "postgresql+psycopg://structia:structia@127.0.0.1:5432/structia"
    app_db_password: str = "structia_app"
    redis_url: str | None = None

    access_token_minutes: int = 30
    refresh_token_days: int = 14
    cookie_secure: bool = False
    cors_origins: str = "http://localhost:3000"
    frontend_url: str = "http://localhost:3000"

    login_max_attempts: int = 5
    login_lock_minutes: int = 15
    rate_limit_per_minute: int = 300
    auth_rate_limit_per_minute: int = 10
    # Nº de proxies propios delante de la API (el frontend Next.js cuenta como 1). 0 = ignorar X-Forwarded-For.
    forwarded_hops: int = 1

    smtp_host: str | None = None
    smtp_port: int = 587
    smtp_user: str | None = None
    smtp_password: str | None = None
    smtp_from: str = "no-reply@structia.local"

    pdf_chromium_executable: str | None = None

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def is_production(self) -> bool:
        return self.environment == "production"

    @model_validator(mode="after")
    def _check_production(self) -> "Settings":
        if self.is_production and (self.secret_key == INSECURE_SECRET or len(self.secret_key) < 32):
            raise ValueError("SECRET_KEY debe definirse (mínimo 32 caracteres) en producción")
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()
