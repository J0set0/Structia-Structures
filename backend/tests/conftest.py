"""Pruebas de integración contra PostgreSQL real (base ``structia_test``), con migraciones Alembic,
rol de aplicación sin privilegios y RLS activo: se prueba lo mismo que se despliega."""
from __future__ import annotations

import os
import uuid
from decimal import Decimal

os.environ.setdefault("TEST_DB_HOST", "127.0.0.1")
HOST = os.environ["TEST_DB_HOST"]
os.environ["ENVIRONMENT"] = "test"
os.environ["DATABASE_ADMIN_URL"] = os.environ.get(
    "TEST_DATABASE_ADMIN_URL", f"postgresql+psycopg://structia:structia@{HOST}:5432/structia_test")
os.environ["DATABASE_URL"] = os.environ.get(
    "TEST_DATABASE_URL", f"postgresql+psycopg://structia_app:structia_app@{HOST}:5432/structia_test")
os.environ["APP_DB_PASSWORD"] = "structia_app"
os.environ["RATE_LIMIT_PER_MINUTE"] = "100000"
os.environ["AUTH_RATE_LIMIT_PER_MINUTE"] = "100000"
os.environ.pop("REDIS_URL", None)
if os.path.exists("/opt/pw-browsers/chromium"):
    os.environ.setdefault("PDF_CHROMIUM_EXECUTABLE", "/opt/pw-browsers/chromium")

import pytest  # noqa: E402
from alembic.config import Config  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import text  # noqa: E402

from alembic import command  # noqa: E402
from app.core.db import admin_session, get_admin_engine  # noqa: E402
from app.services import bootstrap  # noqa: E402

PASSWORD = "Prueba-Segura-2026"


@pytest.fixture(scope="session", autouse=True)
def database():
    engine = get_admin_engine()
    with engine.begin() as conn:
        conn.execute(text("DROP SCHEMA public CASCADE"))
        conn.execute(text("CREATE SCHEMA public"))
    command.upgrade(Config(os.path.join(os.path.dirname(__file__), "..", "alembic.ini")), "head")
    bootstrap.sync_app_role("structia_app")
    yield


class Api:
    """Cliente HTTP autenticado como un usuario concreto."""

    def __init__(self, app, email: str, password: str = PASSWORD):
        self.client = TestClient(app)
        self.email = email
        r = self.client.post("/api/v1/auth/login", json={"email": email, "password": password})
        assert r.status_code == 200, r.text
        self.user = r.json()["data"]["user"]
        self.headers = {"Authorization": f"Bearer {r.json()['data']['access_token']}"}

    def request(self, method: str, path: str, lock: int | None = None, **kw):
        headers = dict(self.headers)
        if lock is not None:
            headers["If-Match"] = str(lock)
        headers.update(kw.pop("headers", {}))
        return self.client.request(method, f"/api/v1{path}", headers=headers, **kw)

    def get(self, path, **kw):
        return self.request("GET", path, **kw)

    def post(self, path, json=None, lock=None, **kw):
        return self.request("POST", path, lock=lock, json=json, **kw)

    def patch(self, path, json=None, lock=None, **kw):
        return self.request("PATCH", path, lock=lock, json=json, **kw)

    def put(self, path, json=None, lock=None, **kw):
        return self.request("PUT", path, lock=lock, json=json, **kw)

    def delete(self, path, lock=None, **kw):
        return self.request("DELETE", path, lock=lock, **kw)

    def ok(self, response, status: int = 200):
        assert response.status_code == status, f"{response.status_code}: {response.text[:600]}"
        return response.json()["data"] if response.content else None


@pytest.fixture(scope="session")
def app(database):
    from app.main import app as fastapi_app

    return fastapi_app


def _company(name: str, tag: str) -> dict:
    company_id, admin_id = bootstrap.create_company(name, name, f"admin@{tag}.test", PASSWORD, f"Admin {tag}")
    bootstrap.add_user(company_id, f"estimador@{tag}.test", f"Estimador {tag}", "Presupuestista", PASSWORD)
    bootstrap.add_user(company_id, f"comercial@{tag}.test", f"Comercial {tag}", "Comercial", PASSWORD)
    bootstrap.add_user(company_id, f"consulta@{tag}.test", f"Consulta {tag}", "Consulta", PASSWORD)
    return {"id": company_id, "admin_id": admin_id, "tag": tag}


@pytest.fixture(scope="session")
def company_a(database):
    return _company("Empresa A S.L.", "a")


@pytest.fixture(scope="session")
def company_b(database):
    return _company("Empresa B S.L.", "b")


@pytest.fixture(scope="session")
def admin(app, company_a):
    return Api(app, "admin@a.test")


@pytest.fixture(scope="session")
def estimator(app, company_a):
    return Api(app, "estimador@a.test")


@pytest.fixture(scope="session")
def sales(app, company_a):
    return Api(app, "comercial@a.test")


@pytest.fixture(scope="session")
def viewer(app, company_a):
    return Api(app, "consulta@a.test")


@pytest.fixture(scope="session")
def admin_b(app, company_b):
    return Api(app, "admin@b.test")


def uid() -> str:
    return uuid.uuid4().hex[:8].upper()


@pytest.fixture(scope="session")
def base_data(admin):
    """Catálogo, recursos, tarifas y coeficientes mínimos de la empresa A."""
    ok = admin.ok
    est = ok(admin.post("/catalog", {"code": "EST-M2", "category": "Estructura completa", "name": "Estructura completa",
                                     "unit": "m2", "covers_codes": ["PIL", "LOS"]}), 201)
    pil = ok(admin.post("/catalog", {"code": "PIL", "category": "Pilares", "name": "Pilares", "unit": "m3"}), 201)
    los = ok(admin.post("/catalog", {"code": "LOS", "category": "Losas", "name": "Losa maciza", "unit": "m2"}), 201)
    mur = ok(admin.post("/catalog", {"code": "MUR", "category": "Muros", "name": "Muro", "unit": "m2"}), 201)
    sin = ok(admin.post("/catalog", {"code": "SIN-TARIFA", "category": "Rampas", "name": "Rampa", "unit": "m2"}), 201)
    hormigon = ok(admin.post("/resources", {"code": "HA25", "name": "Hormigón", "type": "material", "unit": "m3", "unit_cost": "100"}), 201)
    acero = ok(admin.post("/resources", {"code": "B500", "name": "Acero", "type": "material", "unit": "kg", "unit_cost": "1"}), 201)
    oficial = ok(admin.post("/resources", {"code": "OF1", "name": "Oficial", "type": "labor", "unit": "h", "unit_cost": "25"}), 201)
    # Pilares: por m3 -> 1 m3 hormigón (100) + 150 kg acero (150) + 2 h oficial (50) = 300 €/m3
    ok(admin.put(f"/catalog/{pil['id']}/resources", [
        {"resource_id": hormigon["id"], "quantity_per_unit": "1"},
        {"resource_id": acero["id"], "quantity_per_unit": "150"},
        {"resource_id": oficial["id"], "quantity_per_unit": "2"},
    ]))
    tariffs = {}
    for item, price, cost in [(est, "48", "36"), (pil, "500", None), (los, "60", "45"), (mur, "70", "50")]:
        tariffs[item["code"]] = ok(admin.post("/tariffs", {
            "catalog_item_id": item["id"], "scope": "general", "base_price": price, "estimated_cost": cost,
            "valid_from": "2020-01-01", "pending_validation": False}), 201)
    for rule in [
        {"factor_type": "volume", "label": "500-2000", "min_value": "500", "max_value": "2000", "factor": "0.95"},
        {"factor_type": "floors", "label": "4-7", "min_value": "4", "max_value": "8", "factor": "1.05"},
        {"factor_type": "difficulty", "label": "alta", "match_value": "alta", "factor": "1.10"},
    ]:
        ok(admin.post("/tariff-rules", rule), 201)
    client = ok(admin.post("/clients", {"name": "Cliente Base", "tax_id": "B11111111", "province": "Madrid"}), 201)
    return {"est": est, "pil": pil, "los": los, "mur": mur, "sin": sin, "client": client, "tariffs": tariffs,
            "resources": {"hormigon": hormigon, "acero": acero, "oficial": oficial}}


@pytest.fixture
def new_quote(admin, base_data):
    """Fábrica de presupuestos en borrador."""

    def make(api=None, **overrides) -> dict:
        api = api or admin
        body = {"client_id": base_data["client"]["id"], "title": f"Presupuesto {uid()}", "mode": "custom"}
        body.update(overrides)
        return api.ok(api.post("/quotes", body), 201)

    return make


def issue_ready(api: Api, state: dict) -> dict:
    """Valida la fiscalidad para que el presupuesto pueda emitirse."""
    vid = state["version"]["id"]
    return api.ok(api.patch(f"/quote-versions/{vid}", {"tax_validated": True}, lock=state["version"]["lock_version"]))


def D(value) -> Decimal:
    return Decimal(str(value))


def raw_sql(sql: str, **params):
    with admin_session() as db:
        result = db.execute(text(sql), params)
        return result.fetchall() if result.returns_rows else None
