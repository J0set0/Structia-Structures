"""Sesiones de base de datos con contexto de empresa para Row Level Security.

La aplicación se conecta con un rol sin privilegios (``structia_app``). Cada transacción
fija ``app.current_company_id``; las políticas RLS de PostgreSQL filtran por ese valor,
de modo que un olvido de filtro en el código no puede filtrar datos de otra empresa.
"""
from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from functools import lru_cache

from sqlalchemy import Engine, create_engine, event, text
from sqlalchemy.orm import Session, sessionmaker

from .config import get_settings


@lru_cache
def get_engine() -> Engine:
    return create_engine(get_settings().database_url, pool_pre_ping=True, pool_size=10, max_overflow=20)


@lru_cache
def get_admin_engine() -> Engine:
    return create_engine(get_settings().database_admin_url, pool_pre_ping=True, pool_size=2, max_overflow=2)


@lru_cache
def _session_factory() -> sessionmaker[Session]:
    return sessionmaker(bind=get_engine(), expire_on_commit=False, autoflush=True)


@event.listens_for(Session, "after_begin")
def _apply_company_context(session: Session, transaction, connection) -> None:
    company_id = session.info.get("company_id")
    if company_id:
        connection.execute(
            text("SELECT set_config('app.current_company_id', :cid, true)"), {"cid": str(company_id)}
        )


def new_session(company_id: str | None = None) -> Session:
    session = _session_factory()()
    if company_id:
        session.info["company_id"] = str(company_id)
    return session


@contextmanager
def session_scope(company_id: str | None = None) -> Iterator[Session]:
    session = new_session(company_id)
    try:
        yield session
        session.commit()
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


@contextmanager
def admin_session() -> Iterator[Session]:
    """Sesión con el rol propietario (sin RLS). Solo para migraciones, semillas y CLI."""
    session = Session(bind=get_admin_engine(), expire_on_commit=False)
    try:
        yield session
        session.commit()
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()
