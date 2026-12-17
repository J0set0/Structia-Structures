"""Alta de empresas y datos de demostración. Se ejecuta desde la consola (app.cli), nunca vía HTTP."""
from __future__ import annotations

import logging
import uuid
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal as D

from sqlalchemy import select, text

from app.core.db import admin_session, session_scope
from app.core.deps import Ctx, CurrentUser
from app.core.permissions import SYSTEM_ROLES
from app.core.security import hash_password
from app.models import (
    ActualCost,
    CatalogItem,
    CatalogItemResource,
    Client,
    ClientContact,
    Company,
    PriceTariff,
    Project,
    QuoteHeader,
    QuoteItem,
    Resource,
    Role,
    SalesActivity,
    TariffRule,
    User,
)
from app.services import quote_edit as edit
from app.services import quote_lifecycle as life
from app.services.settings import CompanySettings

log = logging.getLogger("structia.bootstrap")
APP_ROLE = "structia_app"


def sync_app_role(password: str) -> None:
    """Fija la contraseña del rol de aplicación (creado por la migración 0002)."""
    with admin_session() as db:
        db.execute(text("SELECT set_config('structia.pw', :p, true)"), {"p": password})
        db.execute(text(f"""
            DO $$ BEGIN
                EXECUTE format('ALTER ROLE {APP_ROLE} WITH LOGIN PASSWORD %L', current_setting('structia.pw'));
            END $$;
        """))


def create_company(name: str, legal_name: str, admin_email: str, admin_password: str, admin_name: str = "Administrador",
                   settings: CompanySettings | None = None, is_demo: bool = False, **fields) -> tuple[uuid.UUID, uuid.UUID]:
    """Crea empresa, roles de sistema y usuario administrador. Devuelve (company_id, admin_id)."""
    with admin_session() as db:
        company = Company(name=name, legal_name=legal_name, settings=(settings or CompanySettings()).to_json(),
                          is_demo=is_demo, **fields)
        db.add(company)
        db.flush()
        roles = {}
        for role_name, spec in SYSTEM_ROLES.items():
            role = Role(company_id=company.id, name=role_name, description=spec["description"],
                        permissions=sorted(spec["permissions"]), is_system=True)
            db.add(role)
            roles[role_name] = role
        db.flush()
        admin = User(company_id=company.id, role_id=roles["Administrador"].id, email=admin_email.lower(),
                     full_name=admin_name, password_hash=hash_password(admin_password))
        db.add(admin)
        db.flush()
        return company.id, admin.id


def add_user(company_id: uuid.UUID, email: str, full_name: str, role_name: str, password: str) -> uuid.UUID:
    with admin_session() as db:
        role = db.execute(select(Role).where(Role.company_id == company_id, Role.name == role_name)).scalar_one()
        user = User(company_id=company_id, role_id=role.id, email=email.lower(), full_name=full_name,
                    password_hash=hash_password(password))
        db.add(user)
        db.flush()
        return user.id


def admin_ctx(db, company_id: uuid.UUID, user_id: uuid.UUID) -> Ctx:
    user = db.get(User, user_id)
    role = db.get(Role, user.role_id)
    return Ctx(db=db, user=CurrentUser(
        id=user.id, company_id=company_id, email=user.email, full_name=user.full_name, role_id=role.id,
        role_name=role.name, permissions=frozenset(role.permissions)), ip="cli")


# ------------------------------------------------------------------ catálogo estándar
# Partidas habituales de estructuras de hormigón. No llevan precio: los precios viven en tarifas.
STANDARD_CATALOG = [
    ("EST-M2", "Estructura completa", "Estructura de hormigón armado completa", "m2",
     "Ejecución completa de la estructura sobre rasante: pilares, vigas, forjados, losas y escaleras, "
     "incluyendo encofrado, desencofrado, colocación de ferralla y hormigonado."),
    ("CIM-LOS", "Cimentaciones", "Losa de cimentación", "m3", None),
    ("ZAP-AIS", "Zapatas", "Zapata aislada", "m3", None),
    ("ZAP-COR", "Zapatas", "Zapata corrida", "m3", None),
    ("VRI", "Vigas riostras", "Viga riostra o centradora", "m3", None),
    ("PIL", "Pilares", "Pilares de hormigón armado", "m3", None),
    ("MUR-1C", "Muros", "Muro de hormigón encofrado a una cara", "m2", None),
    ("MUR-2C", "Muros", "Muro de hormigón encofrado a dos caras", "m2", None),
    ("VIG", "Vigas", "Vigas de cuelgue", "m3", None),
    ("LOS", "Losas", "Losa maciza", "m2", None),
    ("FOR-UNI", "Forjados unidireccionales", "Forjado unidireccional", "m2", None),
    ("FOR-RET", "Forjados reticulares", "Forjado reticular", "m2", None),
    ("ESC", "Escaleras", "Losa de escalera", "m2", None),
    ("RAM", "Rampas", "Rampa de hormigón", "m2", None),
    ("ENC", "Encofrado", "Encofrado", "m2", None),
    ("DES", "Desencofrado", "Desencofrado y limpieza", "m2", None),
    ("FER", "Ferralla", "Colocación de ferralla", "kg", None),
    ("HOR", "Hormigonado", "Vertido y vibrado de hormigón", "m3", None),
    ("MAQ-GRU", "Maquinaria", "Grúa torre", "h", None),
    ("MAQ-BOM", "Maquinaria", "Bombeo de hormigón", "m3", None),
    ("AUX-PRO", "Medios auxiliares", "Protecciones colectivas y andamios", "m2", None),
    ("AUX-PUN", "Medios auxiliares", "Apuntalamiento y cimbras", "m2", None),
]
EST_COVERS = ["PIL", "VIG", "LOS", "FOR-UNI", "FOR-RET", "ESC", "ENC", "DES", "FER", "HOR"]


def seed_standard_catalog(ctx: Ctx) -> dict[str, CatalogItem]:
    existing = {c.code: c for c in ctx.db.execute(select(CatalogItem)).scalars()}
    for code, category, name, unit, description in STANDARD_CATALOG:
        if code not in existing:
            item = CatalogItem(company_id=ctx.company_id, code=code, category=category, name=name, unit=unit,
                               description=description, covers_codes=EST_COVERS if code == "EST-M2" else [],
                               is_subcontract=(code == "MAQ-BOM"))
            ctx.db.add(item)
            existing[code] = item
    ctx.db.flush()
    return existing


# ------------------------------------------------------------------ datos de demostración
DEMO_NOTE = "DATO DE DEMOSTRACIÓN — pendiente de validar por la empresa"
DEMO_RESOURCES = [
    ("MAT-HA25", "Hormigón HA-25/B/20", "material", "m3", "78.00"),
    ("MAT-B500", "Acero corrugado B 500 S", "material", "kg", "0.95"),
    ("MAT-TAB", "Tablero fenólico de encofrado (amortización)", "material", "m2", "2.10"),
    ("MAT-CAS", "Casetón recuperable (amortización)", "material", "ud", "0.60"),
    ("CON-DES", "Desencofrante, separadores y pequeño material", "consumable", "m2", "0.85"),
    ("MO-OF1", "Oficial 1.ª encofrador", "labor", "h", "24.50"),
    ("MO-AYU", "Ayudante encofrador", "labor", "h", "20.80"),
    ("MO-FER", "Oficial ferrallista", "labor", "h", "23.60"),
    ("MAQ-GRU", "Grúa torre con operador", "machinery", "h", "38.00"),
    ("MAQ-VIB", "Vibrador de hormigón", "machinery", "h", "3.20"),
    ("TRA-MAT", "Transporte de material de encofrado", "transport", "ud", "185.00"),
    ("SUB-BOM", "Bombeo de hormigón (subcontrata)", "subcontract", "m3", "9.50"),
]
DEMO_DECOMPOSITIONS = {
    "PIL": [("MAT-HA25", "1.03"), ("MAT-B500", "120"), ("MAT-TAB", "8"), ("CON-DES", "8"), ("MO-OF1", "4.2"),
            ("MO-AYU", "4.2"), ("MAQ-GRU", "0.6"), ("MAQ-VIB", "0.5")],
    "FOR-RET": [("MAT-HA25", "0.19"), ("MAT-B500", "18"), ("MAT-CAS", "2.8"), ("MAT-TAB", "1"), ("CON-DES", "1"),
                ("MO-OF1", "0.55"), ("MO-AYU", "0.55"), ("MAQ-GRU", "0.08"), ("SUB-BOM", "0.19")],
    "LOS": [("MAT-HA25", "0.25"), ("MAT-B500", "22"), ("MAT-TAB", "1"), ("CON-DES", "1"), ("MO-OF1", "0.5"),
            ("MO-AYU", "0.5"), ("MAQ-GRU", "0.07"), ("SUB-BOM", "0.25")],
    "MUR-2C": [("MAT-HA25", "0.30"), ("MAT-B500", "24"), ("MAT-TAB", "2"), ("CON-DES", "2"), ("MO-OF1", "0.75"),
               ("MO-AYU", "0.75"), ("MAQ-GRU", "0.1")],
    "ESC": [("MAT-HA25", "0.20"), ("MAT-B500", "20"), ("MAT-TAB", "1.3"), ("MO-OF1", "1.4"), ("MO-AYU", "1.4")],
    "ZAP-AIS": [("MAT-HA25", "1.05"), ("MAT-B500", "55"), ("MO-OF1", "0.9"), ("MO-AYU", "0.9"), ("MAQ-VIB", "0.3")],
}
# (código, precio base, coste estimado)
DEMO_TARIFFS = [
    ("EST-M2", "48", "36"), ("PIL", "520", None), ("FOR-RET", "62", None), ("FOR-UNI", "54", "41"),
    ("LOS", "66", None), ("MUR-2C", "74", None), ("MUR-1C", "58", "44"), ("ESC", "118", None),
    ("ZAP-AIS", "245", None), ("ZAP-COR", "225", "170"), ("CIM-LOS", "198", "150"), ("VRI", "235", "178"),
    ("VIG", "480", "365"), ("RAM", "72", "55"), ("AUX-PRO", "4.5", "3.2"), ("MAQ-BOM", "12", "9.5"),
]
DEMO_RULES = [
    ("volume", "Obra pequeña (< 500 m²)", "0", "500", None, "1.05"),
    ("volume", "Obra media (500 – 2.000 m²)", "500", "2000", None, "0.95"),
    ("volume", "Obra grande (≥ 2.000 m²)", "2000", None, None, "0.92"),
    ("floors", "Hasta 3 plantas", "0", "4", None, "1.00"),
    ("floors", "De 4 a 7 plantas", "4", "8", None, "1.05"),
    ("floors", "8 plantas o más", "8", None, None, "1.10"),
    ("difficulty", "Dificultad baja", None, None, "baja", "0.97"),
    ("difficulty", "Dificultad media", None, None, "media", "1.00"),
    ("difficulty", "Dificultad alta", None, None, "alta", "1.10"),
    ("difficulty", "Dificultad muy alta", None, None, "muy_alta", "1.20"),
    ("location", "Illes Balears", None, None, "Illes Balears", "1.08"),
]


def seed_demo(company_id: uuid.UUID, admin_id: uuid.UUID, with_quotes: bool = True) -> None:
    """Carga datos de demostración marcados con ``is_demo`` y «pendiente de validación».
    Ningún precio o coste demo debe considerarse una tarifa real de la empresa."""
    today = date.today()
    year_start = date(today.year, 1, 1)
    with session_scope(str(company_id)) as db:
        ctx = admin_ctx(db, company_id, admin_id)
        if db.execute(select(Client).where(Client.is_demo).limit(1)).first():
            log.info("Los datos de demostración ya existen; no se duplican.")
            return
        catalog = seed_standard_catalog(ctx)

        resources = {}
        for code, name, rtype, unit, cost in DEMO_RESOURCES:
            res = Resource(company_id=company_id, code=code, name=name, type=rtype, unit=unit, unit_cost=D(cost),
                           cost_updated_on=today, pending_validation=True, is_demo=True, notes=DEMO_NOTE)
            db.add(res)
            resources[code] = res
        db.flush()
        for item_code, lines in DEMO_DECOMPOSITIONS.items():
            for res_code, qty in lines:
                db.add(CatalogItemResource(company_id=company_id, catalog_item_id=catalog[item_code].id,
                                           resource_id=resources[res_code].id, quantity_per_unit=D(qty)))
        for code, price, cost in DEMO_TARIFFS:
            db.add(PriceTariff(
                company_id=company_id, catalog_item_id=catalog[code].id, name=f"Tarifa general DEMO · {catalog[code].name}",
                scope="general", base_price=D(price), estimated_cost=D(cost) if cost else None, valid_from=year_start,
                pending_validation=True, is_demo=True, notes=DEMO_NOTE,
            ))
        # Una tarifa caducada, para mostrar el aviso correspondiente.
        db.add(PriceTariff(
            company_id=company_id, catalog_item_id=catalog["AUX-PUN"].id, name="Tarifa general DEMO · Apuntalamiento (caducada)",
            scope="general", base_price=D("6.20"), estimated_cost=D("4.60"), valid_from=date(today.year - 1, 1, 1),
            valid_to=date(today.year - 1, 12, 31), pending_validation=True, is_demo=True, notes=DEMO_NOTE,
        ))
        for ftype, label, lo, hi, match, factor in DEMO_RULES:
            db.add(TariffRule(company_id=company_id, factor_type=ftype, label=label, min_value=D(lo) if lo else None,
                              max_value=D(hi) if hi else None, match_value=match, factor=D(factor),
                              pending_validation=True, is_demo=True))

        clients = []
        for name, tax_id, city, province in [
            ("Promociones Demo Norte", "B00000001", "Madrid", "Madrid"),
            ("Constructora Demo Levante", "B00000002", "Valencia", "Valencia"),
            ("Inmobiliaria Demo Sur", "B00000003", "Sevilla", "Sevilla"),
        ]:
            client = Client(company_id=company_id, name=name, legal_name=f"{name}, S.L. (ficticia)", tax_id=tax_id,
                            city=city, province=province, email=f"contacto@{name.split()[2].lower()}.demo.example",
                            payment_terms="Certificación mensual, pago a 60 días", is_demo=True, notes=DEMO_NOTE)
            db.add(client)
            clients.append(client)
        db.flush()
        db.add(ClientContact(company_id=company_id, client_id=clients[0].id, name="Laura Ejemplo",
                             position="Jefa de compras", email="laura@norte.demo.example", is_primary=True))
        projects = []
        for i, (client, name, city, province, surface, above, below, typology, difficulty) in enumerate([
            (clients[0], "Residencial Demo · 24 viviendas", "Madrid", "Madrid", "800", 5, 1, "Residencial plurifamiliar", "alta"),
            (clients[1], "Nave logística Demo", "Paterna", "Valencia", "2400", 1, 0, "Industrial", "media"),
            (clients[2], "Edificio de oficinas Demo", "Sevilla", "Sevilla", "1500", 4, 2, "Terciario", "media"),
        ], start=1):
            project = Project(company_id=company_id, client_id=client.id, code=f"DEMO-{i:03d}", name=name, city=city,
                              province=province, surface_m2=D(surface), floors_above=above, floors_below=below,
                              typology=typology, difficulty=difficulty, is_demo=True, notes=DEMO_NOTE)
            db.add(project)
            projects.append(project)
        db.flush()
        if not with_quotes:
            return

        def mark_demo(version):
            quote = db.get(QuoteHeader, version.quote_id)
            quote.is_demo = True
            db.flush()  # antes de cualquier expire_all(), que descartaría el cambio pendiente
            return quote

        def refreshed(version_id):
            db.expire_all()
            from app.models import QuoteVersion

            return db.get(QuoteVersion, version_id)

        def try_issue(version) -> bool:
            v = refreshed(version.id)
            edit.patch_version(ctx, edit.locked_version(ctx, v.id, v.lock_version), {"tax_validated": True})
            life.recalc(ctx, v.id)
            v = refreshed(v.id)
            savepoint = db.begin_nested()
            try:
                life.issue_version(ctx, v.id, v.lock_version)
                savepoint.commit()
                return True
            except Exception as exc:  # p. ej. Chromium no disponible para el PDF
                savepoint.rollback()
                log.warning("No se pudo emitir el presupuesto demo (%s); queda en borrador.", exc)
                return False

        # 1) Modo rápido por m²: 800 m² · enviada.
        v1 = life.create_quote(ctx, {
            "client_id": clients[0].id, "project_id": projects[0].id, "title": "Estructura residencial 24 viviendas",
            "mode": "quick_m2", "offer_format": "global", "base_catalog_item_id": catalog["EST-M2"].id,
            "materials": {"type:material": "client"},
        })
        q1 = mark_demo(v1)
        if try_issue(v1):
            life.change_status(ctx, q1.id, "sent", "Enviada por correo al cliente")
            q1.next_action, q1.next_action_at, q1.probability = "Llamar para resolver dudas", today + timedelta(days=3), 60
            db.add(SalesActivity(company_id=company_id, quote_id=q1.id, client_id=clients[0].id, user_id=admin_id,
                                 type="email", subject="Envío de oferta", completed_at=datetime.now(UTC)))
            db.add(SalesActivity(company_id=company_id, quote_id=q1.id, client_id=clients[0].id, user_id=admin_id,
                                 type="task", subject="Llamada de seguimiento",
                                 due_at=datetime.now(UTC) + timedelta(days=3)))

        # 2) Detallado con materiales mixtos: en negociación.
        v2 = life.create_quote(ctx, {
            "client_id": clients[1].id, "project_id": projects[1].id, "title": "Estructura nave logística",
            "mode": "detailed", "offer_format": "detailed",
            "items": [
                {"chapter_name": "Cimentación", "catalog_item_id": catalog["ZAP-AIS"].id, "quantity": D("180")},
                {"chapter_name": "Estructura", "catalog_item_id": catalog["PIL"].id, "quantity": D("96")},
                {"chapter_name": "Estructura", "catalog_item_id": catalog["LOS"].id, "quantity": D("2400")},
                {"chapter_name": "Estructura", "catalog_item_id": catalog["MUR-2C"].id, "quantity": D("320")},
            ],
            "materials": {"type:material": "client"},
        })
        q2 = mark_demo(v2)
        # Excepción de partida: en muros, la empresa sí aporta los materiales.
        v2r = refreshed(v2.id)
        wall = db.execute(select(QuoteItem).where(QuoteItem.version_id == v2.id, QuoteItem.code == "MUR-2C")).scalar_one()
        edit.set_assignments(ctx, edit.locked_version(ctx, v2r.id, v2r.lock_version), wall, {"type:material": "livanza"})
        life.recalc(ctx, v2.id)
        if try_issue(v2):
            life.change_status(ctx, q2.id, "sent")
            life.change_status(ctx, q2.id, "negotiation", "El cliente pide revisar el precio de losa")
            q2.probability = 40

        # 3) Aceptada y convertida en obra, con costes reales.
        v3 = life.create_quote(ctx, {
            "client_id": clients[2].id, "project_id": projects[2].id, "title": "Estructura edificio de oficinas",
            "mode": "combined", "offer_format": "global", "base_catalog_item_id": catalog["EST-M2"].id,
            "items": [{"chapter_name": "Partidas adicionales", "catalog_item_id": catalog["MUR-1C"].id, "quantity": D("410")}],
        })
        q3 = mark_demo(v3)
        if try_issue(v3):
            life.change_status(ctx, q3.id, "sent")
            life.change_status(ctx, q3.id, "accepted", "Aceptada por el cliente")
            for category, description, amount, days in [
                ("labor", "Cuadrilla de encofradores · mes 1", "21400", 60),
                ("machinery", "Alquiler grúa torre · mes 1", "5200", 58),
                ("material", "Tablero y consumibles", "6900", 50),
                ("labor", "Cuadrilla de encofradores · mes 2", "23800", 30),
                ("subcontract", "Bombeos de hormigón", "4100", 20),
            ]:
                db.add(ActualCost(company_id=company_id, project_id=projects[2].id, category=category,
                                  description=f"{description} (demo)", cost_date=today - timedelta(days=days),
                                  amount=D(amount), created_by=admin_id))

        # 4) Borrador personalizado, con una partida sin tarifa (precio pendiente).
        v4 = life.create_quote(ctx, {
            "client_id": clients[0].id, "title": "Ampliación sótano · consulta previa", "mode": "custom",
            "items": [
                {"chapter_name": "Sótano", "catalog_item_id": catalog["MUR-1C"].id, "quantity": D("210")},
                {"chapter_name": "Sótano", "catalog_item_id": catalog["AUX-PUN"].id, "quantity": D("300")},
                {"chapter_name": "Sótano", "description": "Recalce de zapata existente", "unit": "ud", "quantity": D("4")},
            ],
        })
        mark_demo(v4)
        db.flush()


def purge_demo(company_id: uuid.UUID) -> None:
    """Elimina los datos de demostración. Requiere desactivar temporalmente los triggers de
    inmutabilidad, por lo que solo puede ejecutarlo el rol propietario desde la consola."""
    guarded = ["quote_versions", "quote_chapters", "quote_items", "item_resources", "material_assignments",
               "quote_calculations", "quote_documents", "quote_status_history"]
    with admin_session() as db:
        for table in guarded:
            db.execute(text(f"ALTER TABLE {table} DISABLE TRIGGER USER"))
        p = {"c": company_id}
        db.execute(text("UPDATE projects SET awarded_version_id = NULL WHERE company_id = :c AND is_demo"), p)
        # Se devuelven a borrador para poder soltar la versión aceptada (restricción accepted_has_version).
        db.execute(text("UPDATE quote_headers SET status = 'draft', current_version_id = NULL, accepted_version_id = NULL "
                        "WHERE company_id = :c AND is_demo"), p)
        db.execute(text("DELETE FROM quote_documents WHERE company_id = :c AND version_id IN (SELECT v.id FROM "
                        "quote_versions v JOIN quote_headers q ON q.id = v.quote_id WHERE q.is_demo)"), p)
        db.execute(text("DELETE FROM quote_headers WHERE company_id = :c AND is_demo"), p)
        db.execute(text("DELETE FROM actual_costs WHERE company_id = :c AND project_id IN "
                        "(SELECT id FROM projects WHERE is_demo)"), p)
        db.execute(text("DELETE FROM projects WHERE company_id = :c AND is_demo"), p)
        db.execute(text("DELETE FROM sales_activities WHERE company_id = :c AND client_id IN "
                        "(SELECT id FROM clients WHERE is_demo)"), p)
        db.execute(text("DELETE FROM clients WHERE company_id = :c AND is_demo"), p)
        db.execute(text("DELETE FROM tariff_rules WHERE company_id = :c AND is_demo"), p)
        db.execute(text("DELETE FROM price_tariffs WHERE company_id = :c AND is_demo"), p)
        db.execute(text("DELETE FROM catalog_item_resources WHERE company_id = :c AND resource_id IN "
                        "(SELECT id FROM resources WHERE is_demo)"), p)
        db.execute(text("DELETE FROM resources WHERE company_id = :c AND is_demo"), p)
        for table in guarded:
            db.execute(text(f"ALTER TABLE {table} ENABLE TRIGGER USER"))
