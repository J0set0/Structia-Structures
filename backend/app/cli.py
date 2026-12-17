"""Consola de administración de STRUCTIA.

    python -m app.cli sync-app-role
    python -m app.cli create-company --name "…" --admin-email … --admin-password …
    python -m app.cli bootstrap            # empresa inicial (Encofrados Livanza S.L.) si no hay ninguna
    python -m app.cli seed-demo            # datos de demostración marcados como tales
    python -m app.cli purge-demo
    python -m app.cli expire-quotes        # caduca ofertas vencidas (para cron diario)
"""
from __future__ import annotations

import argparse
import logging
import os
import sys

from sqlalchemy import select

from app.core.config import get_settings
from app.core.db import admin_session, session_scope
from app.models import Company, Role, User
from app.services import bootstrap
from app.services.settings import CompanySettings

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
log = logging.getLogger("structia.cli")

INITIAL_COMPANY = "Encofrados Livanza S.L."


def _first_company() -> tuple | None:
    with admin_session() as db:
        company = db.execute(select(Company).order_by(Company.created_at)).scalars().first()
        if not company:
            return None
        admin = db.execute(
            select(User).join(Role, Role.id == User.role_id)
            .where(User.company_id == company.id, Role.name == "Administrador").order_by(User.created_at)
        ).scalars().first()
        return company.id, admin.id if admin else None


def cmd_bootstrap(args) -> None:
    if _first_company():
        log.info("Ya existe una empresa; no se crea otra.")
        return
    email = args.admin_email or os.environ.get("ADMIN_EMAIL")
    password = args.admin_password or os.environ.get("ADMIN_PASSWORD")
    if not email or not password:
        sys.exit("Defina ADMIN_EMAIL y ADMIN_PASSWORD (o --admin-email/--admin-password) para la empresa inicial.")
    # Parámetros iniciales editables y marcados como pendientes de validación (parameters_validated=False).
    settings = CompanySettings(
        quote_prefix="LIV",
        payment_terms="Certificaciones mensuales. Pago según condiciones pactadas.",
        conditions="Precios válidos para las mediciones y condiciones de obra indicadas.\n"
                   "El cliente facilitará acceso, acopio, agua y suministro eléctrico a pie de obra.",
        exclusions="Licencias, tasas, proyecto y dirección facultativa.\nControl de calidad y ensayos.",
    )
    company_id, admin_id = bootstrap.create_company(
        INITIAL_COMPANY, INITIAL_COMPANY, email, password, args.admin_name or "Administrador", settings=settings)
    # Catálogo estándar de estructuras, sin precios: las tarifas las introduce o importa la empresa.
    with session_scope(str(company_id)) as db:
        bootstrap.seed_standard_catalog(bootstrap.admin_ctx(db, company_id, admin_id))
    log.info("Empresa inicial creada: %s (%s). Administrador: %s", INITIAL_COMPANY, company_id, email)


def cmd_create_company(args) -> None:
    company_id, _ = bootstrap.create_company(args.name, args.legal_name or args.name, args.admin_email,
                                             args.admin_password, args.admin_name or "Administrador")
    log.info("Empresa creada: %s", company_id)


def cmd_seed_demo(args) -> None:
    found = _first_company()
    if not found or not found[1]:
        sys.exit("No hay empresa inicial. Ejecute antes «bootstrap».")
    company_id, admin_id = found
    password = os.environ.get("DEMO_USERS_PASSWORD")
    if password:
        with admin_session() as db:
            existing = {u.email for u in db.execute(select(User).where(User.company_id == company_id)).scalars()}
        for email, name, role in [("presupuestos@livanza.demo.example", "Paula Presupuestista (demo)", "Presupuestista"),
                                  ("comercial@livanza.demo.example", "Carlos Comercial (demo)", "Comercial")]:
            if email not in existing:
                bootstrap.add_user(company_id, email, name, role, password)
    bootstrap.seed_demo(company_id, admin_id, with_quotes=not args.no_quotes)
    log.info("Datos de demostración cargados (marcados como DEMO y pendientes de validación).")


def cmd_purge_demo(args) -> None:
    found = _first_company()
    if found:
        bootstrap.purge_demo(found[0])
        log.info("Datos de demostración eliminados.")


def cmd_seed_catalog(args) -> None:
    found = _first_company()
    if not found or not found[1]:
        sys.exit("No hay empresa inicial.")
    with session_scope(str(found[0])) as db:
        bootstrap.seed_standard_catalog(bootstrap.admin_ctx(db, found[0], found[1]))
    log.info("Catálogo estándar de partidas cargado (sin precios).")


def cmd_expire(args) -> None:
    from app.services.quote_lifecycle import expire_overdue

    with admin_session() as db:
        companies = [(c.id,) for c in db.execute(select(Company)).scalars()]
    total = 0
    for (company_id,) in companies:
        with admin_session() as adb:
            admin = adb.execute(select(User).where(User.company_id == company_id, User.is_active)
                                .order_by(User.created_at)).scalars().first()
        if not admin:
            continue
        with session_scope(str(company_id)) as db:
            total += expire_overdue(bootstrap.admin_ctx(db, company_id, admin.id))
    log.info("Ofertas caducadas: %s", total)


def main() -> None:
    parser = argparse.ArgumentParser(prog="app.cli", description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("sync-app-role").set_defaults(fn=lambda a: bootstrap.sync_app_role(get_settings().app_db_password))
    p = sub.add_parser("bootstrap")
    p.add_argument("--admin-email")
    p.add_argument("--admin-password")
    p.add_argument("--admin-name")
    p.set_defaults(fn=cmd_bootstrap)
    p = sub.add_parser("create-company")
    p.add_argument("--name", required=True)
    p.add_argument("--legal-name")
    p.add_argument("--admin-email", required=True)
    p.add_argument("--admin-password", required=True)
    p.add_argument("--admin-name")
    p.set_defaults(fn=cmd_create_company)
    p = sub.add_parser("seed-demo")
    p.add_argument("--no-quotes", action="store_true")
    p.set_defaults(fn=cmd_seed_demo)
    sub.add_parser("seed-catalog").set_defaults(fn=cmd_seed_catalog)
    sub.add_parser("purge-demo").set_defaults(fn=cmd_purge_demo)
    sub.add_parser("expire-quotes").set_defaults(fn=cmd_expire)
    args = parser.parse_args()
    args.fn(args)


if __name__ == "__main__":
    main()
