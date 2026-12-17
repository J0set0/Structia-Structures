"""Obligatorios 8 y 10: aislamiento entre empresas, permisos, autenticación y concurrencia."""
import threading
import uuid

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from app.core.db import admin_session, session_scope

from .conftest import PASSWORD, Api, issue_ready, uid


# ------------------------------------------------------------------ aislamiento multiempresa
def test_empresa_b_no_ve_ni_modifica_datos_de_a(admin, admin_b, base_data, new_quote):
    quote = new_quote(items=[{"catalog_item_id": base_data["los"]["id"], "quantity": "10"}])
    client_id, version_id, quote_id = base_data["client"]["id"], quote["version"]["id"], quote["quote"]["id"]

    assert admin_b.ok(admin_b.get("/clients"))  == []
    assert admin_b.ok(admin_b.get("/quotes")) == []
    assert admin_b.ok(admin_b.get("/catalog")) == []
    assert admin_b.ok(admin_b.get("/tariffs")) == []
    for method, path, body in [
        ("GET", f"/clients/{client_id}", None), ("PATCH", f"/clients/{client_id}", {"name": "Hackeado"}),
        ("DELETE", f"/clients/{client_id}", None), ("GET", f"/quotes/{quote_id}", None),
        ("GET", f"/quote-versions/{version_id}", None), ("GET", f"/quote-versions/{version_id}/preview", None),
        ("PATCH", f"/quote-versions/{version_id}", {"discount_pct": "50"}),
        ("POST", f"/quotes/{quote_id}/status", {"status": "rejected"}),
        ("GET", f"/tariffs/{base_data['tariffs']['LOS']['id']}", None),
        ("GET", f"/resources/{base_data['resources']['acero']['id']}", None),
    ]:
        r = admin_b.request(method, path, json=body, lock=quote["version"]["lock_version"])
        assert r.status_code == 404, f"{method} {path} -> {r.status_code}"
    assert admin.ok(admin.get(f"/clients/{client_id}"))["name"] == "Cliente Base"

    # Referencias cruzadas: B no puede colgar una obra, tarifa o presupuesto de registros de A.
    assert admin_b.post("/projects", {"client_id": client_id, "name": "Obra intrusa"}).status_code == 404
    assert admin_b.post("/quotes", {"client_id": client_id, "title": "x"}).status_code == 404
    assert admin_b.post("/tariffs", {"catalog_item_id": base_data["los"]["id"], "base_price": "1",
                                     "valid_from": "2024-01-01"}).status_code == 404
    own_client = admin_b.ok(admin_b.post("/clients", {"name": "Cliente de B"}), 201)
    r = admin_b.post("/quotes", {"client_id": own_client["id"], "title": "x",
                                 "items": [{"catalog_item_id": base_data["los"]["id"], "quantity": "1"}]})
    assert r.status_code == 404
    # El mismo código o CIF puede existir en dos empresas sin colisionar.
    assert admin_b.post("/catalog", {"code": "LOS", "category": "Losas", "name": "Losa B", "unit": "m2"}).status_code == 201
    assert admin_b.post("/clients", {"name": "Otro", "tax_id": "B11111111"}).status_code == 201


def test_rls_filtra_aunque_el_codigo_olvide_el_filtro(company_a, company_b, base_data):
    """Row Level Security en PostgreSQL con el rol de la aplicación, sin pasar por la API."""
    a, b = str(company_a["id"]), str(company_b["id"])
    with session_scope(a) as db:
        role = db.execute(text("SELECT current_user, (SELECT rolsuper OR rolbypassrls FROM pg_roles "
                               "WHERE rolname = current_user)")).one()
        assert role == ("structia_app", False)
        names_a = {r[0] for r in db.execute(text("SELECT name FROM clients"))}
        assert "Cliente Base" in names_a
        assert db.execute(text("SELECT count(*) FROM companies")).scalar() == 1
    with session_scope(b) as db:
        assert "Cliente Base" not in {r[0] for r in db.execute(text("SELECT name FROM clients"))}
        assert db.execute(text("SELECT count(*) FROM clients WHERE company_id = :a"), {"a": a}).scalar() == 0
        assert db.execute(text("UPDATE clients SET name = 'x' WHERE company_id = :a"), {"a": a}).rowcount == 0
        assert db.execute(text("DELETE FROM quote_headers WHERE company_id = :a"), {"a": a}).rowcount == 0
    # Sin contexto de empresa no se ve nada.
    with session_scope() as db:
        for table in ("clients", "users", "quote_headers", "price_tariffs", "audit_logs", "companies"):
            assert db.execute(text(f"SELECT count(*) FROM {table}")).scalar() == 0
    # No se puede insertar para otra empresa (WITH CHECK).
    with pytest.raises(DBAPIError) as exc:
        with session_scope(b) as db:
            db.execute(text("INSERT INTO clients (id, company_id, name) VALUES (gen_random_uuid(), :a, 'Intruso')"), {"a": a})
    assert "row-level security" in str(exc.value)
    # El rol de aplicación no puede crear ni borrar empresas, ni tocar el historial de migraciones.
    for sql in ["INSERT INTO companies (id, name, legal_name) VALUES (gen_random_uuid(), 'x', 'x')",
                "DELETE FROM companies", "SELECT * FROM alembic_version"]:
        with pytest.raises(DBAPIError) as exc:
            with session_scope(b) as db:
                db.execute(text(sql))
        assert "permission denied" in str(exc.value)


def test_claves_foraneas_exigen_misma_empresa(company_a, company_b, base_data):
    """Incluso con el rol propietario (sin RLS), la base de datos rechaza relaciones entre empresas."""
    with pytest.raises(DBAPIError) as exc:
        with admin_session() as db:
            db.execute(text("INSERT INTO projects (id, company_id, client_id, code, name) "
                            "VALUES (gen_random_uuid(), :b, :client, 'X-1', 'Obra cruzada')"),
                       {"b": company_b["id"], "client": base_data["client"]["id"]})
    assert "same_company" in str(exc.value)
    with pytest.raises(DBAPIError):
        with admin_session() as db:
            db.execute(text("INSERT INTO price_tariffs (id, company_id, catalog_item_id, name, scope, base_price, valid_from) "
                            "VALUES (gen_random_uuid(), :b, :item, 'x', 'general', 1, now())"),
                       {"b": company_b["id"], "item": base_data["los"]["id"]})


def test_tokens_de_una_empresa_no_sirven_para_otra(app, admin):
    from app.core.security import create_access_token

    forged = create_access_token(admin.user["id"], str(uuid.uuid4()), 0)
    r = TestClient(app).get("/api/v1/clients", headers={"Authorization": f"Bearer {forged}"})
    assert r.status_code == 401


# ------------------------------------------------------------------ permisos y confidencialidad de costes
COST_KEYS = {"economics", "cost_source", "manual_unit_cost", "estimated_unit_cost", "direct_cost", "subcontract_cost",
             "imputable_cost", "profit", "margin_pct", "unit_cost", "target_margin_pct", "min_margin_pct",
             "indirect_cost_pct", "notes_internal", "client_supplied_value", "cost"}


def _keys(obj, found=None):
    found = set() if found is None else found
    if isinstance(obj, dict):
        for k, v in obj.items():
            found.add(k)
            _keys(v, found)
    elif isinstance(obj, list):
        for v in obj:
            _keys(v, found)
    return found


def test_comercial_no_recibe_costes_ni_margenes(admin, sales, base_data, new_quote):
    s = new_quote(items=[{"catalog_item_id": base_data["pil"]["id"], "quantity": "10"}])
    s = admin.ok(admin.patch(f"/quote-versions/{s['version']['id']}", {"discount_pct": "50"}, lock=s["version"]["lock_version"]))
    assert "economics" in s and s["approval"]["required"]
    vid = s["version"]["id"]

    seen = sales.ok(sales.get(f"/quote-versions/{vid}"))
    assert not (_keys(seen) & COST_KEYS), _keys(seen) & COST_KEYS
    assert seen["can"] == {"view_costs": False, "edit": True, "issue": False, "approve": False, "new_version": False}
    assert seen["totals"] == s["totals"]  # lo comercial sí lo ve
    assert [r["name"] for r in seen["items"][0]["resources"]] == [r["name"] for r in s["items"][0]["resources"]]
    # Los motivos de aprobación mencionan el precio mínimo: se sustituyen por un texto neutro.
    assert all("mínimo" not in r and "€" not in r for r in seen["approval"]["reasons"])
    assert not any(n["code"] in ("COST_MISSING", "SELLING_AT_LOSS", "COST_ESTIMATED") for n in seen["notices"])

    listing = sales.ok(sales.get("/quotes"))
    assert all(q["margin_pct"] is None for q in listing)
    detail = sales.ok(sales.get(f"/quotes/{s['quote']['id']}"))
    assert all(v["margin_pct"] is None for v in detail["versions"])
    assert sales.ok(sales.get("/tariffs"))[0]["estimated_cost"] is None
    assert sales.ok(sales.get(f"/catalog/{base_data['pil']['id']}"))["resources"][0]["unit_cost"] is None
    assert sales.ok(sales.get("/dashboard"))["avg_margin_offered"] is None
    assert sales.ok(sales.get("/company"))["settings"] is None

    lock = seen["version"]["lock_version"]
    item = seen["items"][0]["id"]
    for method, path, body in [
        ("PATCH", f"/quote-versions/{vid}/items/{item}", {"manual_unit_cost": "1"}),
        ("PATCH", f"/quote-versions/{vid}", {"indirect_cost_pct": "0"}),
        ("PATCH", f"/quote-versions/{vid}", {"min_margin_pct": "0"}),
        ("PUT", f"/quote-versions/{vid}/items/{item}/resources", []),
        ("POST", f"/quote-versions/{vid}/issue", None),
        ("POST", f"/quote-versions/{vid}/approve", {}),
        ("GET", "/resources", None), ("GET", "/reports/profitability", None), ("GET", "/reports/conversion", None),
        ("GET", "/actual-costs", None), ("GET", "/users", None), ("GET", "/audit-logs", None),
        ("PUT", "/company/settings", {}), ("POST", "/tariffs", {"catalog_item_id": base_data["los"]["id"],
                                                                 "base_price": "1", "valid_from": "2024-01-01"}),
        ("POST", "/imports/clients/upload", None),
    ]:
        r = sales.request(method, path, json=body, lock=lock)
        assert r.status_code == 403, f"{method} {path} -> {r.status_code} {r.text[:120]}"
    # Sí puede hacer su trabajo comercial: editar cantidades y descuentos.
    ok = sales.ok(sales.patch(f"/quote-versions/{vid}/items/{item}", {"quantity": "12"}, lock=lock))
    assert ok["totals"]["subtotal"] == "6000.00" and "economics" not in ok


def test_rol_consulta_es_solo_lectura(viewer, base_data, new_quote):
    s = new_quote()
    assert viewer.get("/clients").status_code == 200 and viewer.get("/quotes").status_code == 200
    for method, path, body in [
        ("POST", "/clients", {"name": "x"}), ("POST", "/quotes", {"client_id": base_data["client"]["id"], "title": "x"}),
        ("PATCH", f"/quote-versions/{s['version']['id']}", {"discount_pct": "1"}),
        ("DELETE", f"/quotes/{s['quote']['id']}", None), ("POST", f"/quotes/{s['quote']['id']}/status", {"status": "rejected"}),
        ("GET", "/tariffs", None),
    ]:
        assert viewer.request(method, path, json=body, lock=1).status_code == 403, path


def test_gestion_de_usuarios_y_ultimo_administrador(admin, app):
    roles = {r["name"]: r for r in admin.ok(admin.get("/roles"))}
    email = f"nuevo.{uid().lower()}@example.com"
    assert admin.post("/users", {"email": email, "full_name": "Nuevo", "role_id": roles["Comercial"]["id"],
                                 "password": "corta"}).status_code == 422
    user = admin.ok(admin.post("/users", {"email": email, "full_name": "Nuevo", "role_id": roles["Comercial"]["id"],
                                          "password": PASSWORD}), 201)
    assert admin.post("/users", {"email": email.upper(), "full_name": "Dup", "role_id": roles["Comercial"]["id"],
                                 "password": PASSWORD}).status_code == 409
    session = Api(app, email)
    assert session.get("/clients").status_code == 200
    # Desactivar al usuario invalida de inmediato sus tokens.
    admin.ok(admin.patch(f"/users/{user['id']}", {"is_active": False}))
    assert session.get("/clients").status_code == 401
    assert TestClient(app).post("/api/v1/auth/login", json={"email": email, "password": PASSWORD}).status_code == 401
    # No se puede dejar la empresa sin administrador.
    r = admin.patch(f"/users/{admin.user['id']}", {"role_id": roles["Comercial"]["id"]})
    assert r.status_code == 409 and r.json()["error"]["code"] == "LAST_ADMIN"
    assert admin.patch(f"/users/{admin.user['id']}", {"is_active": False}).status_code == 409
    assert admin.post("/roles", {"name": "Raro", "permissions": ["no.existe"]}).status_code == 422


def test_roles_de_sistema_protegidos(admin):
    roles = {r["name"]: r for r in admin.ok(admin.get("/roles"))}
    administrador, consulta = roles["Administrador"], roles["Consulta"]
    # El rol de administración no se puede recortar, renombrar ni eliminar.
    recortado = {"name": "Administrador", "description": None, "permissions": ["clients.read"]}
    r = admin.patch(f"/roles/{administrador['id']}", recortado)
    assert r.status_code == 409 and r.json()["error"]["code"] == "SYSTEM_ROLE"
    assert admin.patch(f"/roles/{consulta['id']}", {**consulta, "name": "Otro nombre"}).status_code == 409
    for role in (administrador, consulta):
        r = admin.delete(f"/roles/{role['id']}")
        assert r.status_code == 409 and r.json()["error"]["code"] == "SYSTEM_ROLE"
    # Los demás roles de sistema sí admiten ajustar permisos, y los personalizados se gestionan libremente.
    ajustado = admin.ok(admin.patch(f"/roles/{consulta['id']}", {**consulta, "permissions": consulta["permissions"]}))
    assert ajustado["is_system"] is True
    propio = admin.ok(admin.post("/roles", {"name": f"Propio {uid()}", "permissions": ["clients.read"]}), 201)
    admin.ok(admin.patch(f"/roles/{propio['id']}", {"name": propio["name"] + " bis", "permissions": []}))
    assert admin.delete(f"/roles/{propio['id']}").status_code == 204
    assert {r["name"] for r in admin.ok(admin.get("/roles"))} >= {"Administrador", "Consulta"}


# ------------------------------------------------------------------ autenticación
def test_login_bloqueo_refresh_y_recuperacion(app, company_b, monkeypatch):
    from app.api.v1 import auth as auth_module

    email = "consulta@b.test"
    client = TestClient(app)
    assert client.get("/api/v1/clients").status_code == 401
    assert client.get("/api/v1/clients", headers={"Authorization": "Bearer basura"}).status_code == 401
    bad = client.post("/api/v1/auth/login", json={"email": email, "password": "incorrecta"})
    missing = client.post("/api/v1/auth/login", json={"email": "nadie@b.test", "password": "incorrecta"})
    assert bad.status_code == missing.status_code == 401 and bad.json() == missing.json()  # sin enumeración de usuarios

    ok = client.post("/api/v1/auth/login", json={"email": email.upper(), "password": PASSWORD})
    assert ok.status_code == 200
    cookie = ok.headers["set-cookie"].lower()
    assert "httponly" in cookie and "samesite=strict" in cookie and "path=/api/v1/auth" in cookie
    assert client.post("/api/v1/auth/refresh").status_code == 403  # falta la cabecera anti-CSRF
    refreshed = client.post("/api/v1/auth/refresh", headers={"X-Requested-With": "XMLHttpRequest"})
    assert refreshed.status_code == 200 and refreshed.json()["data"]["user"]["email"] == email
    # Un token de refresco no vale como token de acceso.
    refresh_token = client.cookies.get("structia_refresh")
    assert client.get("/api/v1/clients", headers={"Authorization": f"Bearer {refresh_token}"}).status_code == 401

    # Recuperación de contraseña: token de un solo uso; invalida sesiones previas.
    sent = {}
    monkeypatch.setattr(auth_module, "send_mail", lambda to, subject, body: sent.update(to=to, body=body))
    r1 = client.post("/api/v1/auth/forgot-password", json={"email": email})
    r2 = client.post("/api/v1/auth/forgot-password", json={"email": "nadie@b.test"})
    assert r1.status_code == r2.status_code == 200 and r1.json() == r2.json()
    token = sent["body"].split("token=")[1].split()[0]
    old_access = ok.json()["data"]["access_token"]
    assert client.post("/api/v1/auth/reset-password", json={"token": token, "password": "1234567890"}).status_code == 422
    new_password = "Nueva-Clave-2026"
    assert client.post("/api/v1/auth/reset-password", json={"token": token, "password": new_password}).status_code == 200
    assert client.post("/api/v1/auth/reset-password", json={"token": token, "password": new_password}).status_code == 422
    assert client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {old_access}"}).status_code == 401
    assert client.post("/api/v1/auth/login", json={"email": email, "password": new_password}).status_code == 200

    # Bloqueo tras intentos fallidos.
    for _ in range(5):
        assert client.post("/api/v1/auth/login", json={"email": email, "password": "mal"}).status_code == 401
    locked = client.post("/api/v1/auth/login", json={"email": email, "password": new_password})
    assert locked.status_code == 401 and locked.json()["error"]["code"] == "ACCOUNT_LOCKED"


def test_rate_limit():
    from app.core.errors import TooManyRequests
    from app.core.ratelimit import RateLimiter

    limiter = RateLimiter()
    for _ in range(3):
        limiter.hit("k", 3)
    with pytest.raises(TooManyRequests):
        limiter.hit("k", 3)
    limiter.hit("otra", 3)


def test_cabeceras_de_seguridad_y_errores_normalizados(admin):
    r = admin.get("/clients")
    assert r.headers["x-content-type-options"] == "nosniff" and r.headers["x-frame-options"] == "DENY"
    assert r.headers["cache-control"] == "no-store"
    r = admin.get(f"/clients/{uuid.uuid4()}")
    assert r.status_code == 404 and set(r.json()["error"]) == {"code", "message", "details"}
    r = admin.post("/clients", {"name": ""})
    assert r.status_code == 422 and r.json()["error"]["details"][0]["field"] == "name"
    assert admin.get("/clients?sort=password_hash").status_code == 422
    # Inyección SQL en búsqueda: se trata como texto.
    assert admin.ok(admin.get("/clients", params={"q": "'; DROP TABLE clients; --"})) == []
    assert admin.get("/clients").status_code == 200


def test_auditoria_es_solo_insercion(admin, company_a):
    admin.ok(admin.post("/clients", {"name": f"Auditado {uid()}"}), 201)
    logs = admin.ok(admin.get("/audit-logs?entity=client"))
    assert logs and logs[0]["action"] == "create" and logs[0]["user_name"] == "Admin a"
    for sql in ["UPDATE audit_logs SET summary = 'x'", "DELETE FROM audit_logs"]:
        with pytest.raises(DBAPIError) as exc:
            with session_scope(str(company_a["id"])) as db:
                db.execute(text(sql))
        assert "APPEND_ONLY" in str(exc.value)


# ------------------------------------------------------------------ concurrencia
def test_concurrencia_optimista(admin, estimator, new_quote):
    s = new_quote(items=[{"description": "X", "unit": "ud", "quantity": "1", "base_unit_price": "100"}])
    vid, item, lock = s["version"]["id"], s["items"][0]["id"], s["version"]["lock_version"]
    assert admin.patch(f"/quote-versions/{vid}/items/{item}", {"quantity": "2"}).status_code == 422  # sin If-Match
    first = admin.ok(admin.patch(f"/quote-versions/{vid}/items/{item}", {"quantity": "2"}, lock=lock))
    assert first["version"]["lock_version"] == lock + 1
    # Otro usuario con el estado antiguo: su cambio no pisa el anterior.
    stale = estimator.patch(f"/quote-versions/{vid}/items/{item}", {"quantity": "9"}, lock=lock)
    assert stale.status_code == 409 and stale.json()["error"]["code"] == "VERSION_CONFLICT"
    assert stale.json()["error"]["details"]["current_lock_version"] == lock + 1
    assert admin.ok(admin.get(f"/quote-versions/{vid}"))["items"][0]["quantity"] == "2.000000"


def test_escrituras_simultaneas_solo_gana_una(app, admin, new_quote):
    s = new_quote(items=[{"description": "X", "unit": "ud", "quantity": "1", "base_unit_price": "100"}])
    vid, item, lock = s["version"]["id"], s["items"][0]["id"], s["version"]["lock_version"]
    results: list[int] = []
    barrier = threading.Barrier(8)

    def worker(n: int) -> None:
        client = TestClient(app)
        barrier.wait()
        r = client.patch(f"/api/v1/quote-versions/{vid}/items/{item}", json={"quantity": str(n + 2)},
                         headers={**admin.headers, "If-Match": str(lock)})
        results.append(r.status_code)

    threads = [threading.Thread(target=worker, args=(n,)) for n in range(8)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert sorted(results) == [200] + [409] * 7
    assert admin.ok(admin.get(f"/quote-versions/{vid}"))["version"]["lock_version"] == lock + 1


def test_numeracion_sin_duplicados_en_paralelo(app, admin, base_data):
    numbers: list[str] = []

    def worker() -> None:
        r = TestClient(app).post("/api/v1/quotes", headers=admin.headers,
                                 json={"client_id": base_data["client"]["id"], "title": "Paralelo"})
        assert r.status_code == 201, r.text
        numbers.append(r.json()["data"]["quote"]["number"])

    threads = [threading.Thread(target=worker) for _ in range(10)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert len(numbers) == len(set(numbers)) == 10


def test_emision_doble_simultanea(app, admin, base_data, new_quote):
    s = issue_ready(admin, new_quote(items=[{"catalog_item_id": base_data["los"]["id"], "quantity": "10"}]))
    vid, lock = s["version"]["id"], s["version"]["lock_version"]
    codes: list[int] = []

    def worker() -> None:
        r = TestClient(app).post(f"/api/v1/quote-versions/{vid}/issue", headers={**admin.headers, "If-Match": str(lock)})
        codes.append(r.status_code)

    threads = [threading.Thread(target=worker) for _ in range(2)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert sorted(codes) == [200, 409]
    detail = admin.ok(admin.get(f"/quotes/{s['quote']['id']}"))
    assert len(detail["versions"]) == 1 and len(detail["versions"][0]["documents"]) == 1


# ------------------------------------------------------------------ datos de demostración
def test_datos_de_demostracion_identificados_y_purgables(app):
    """Todo lo que crea la carga de demostración queda marcado, y la purga no deja restos."""
    from app.services import bootstrap

    tag = f"demo{uid().lower()}"
    company_id, admin_id = bootstrap.create_company(f"Demo {tag}", f"Demo {tag}", f"admin@{tag}.test", PASSWORD)
    bootstrap.seed_demo(company_id, admin_id)
    counts = "SELECT count(*), count(*) FILTER (WHERE is_demo) FROM {} WHERE company_id = :c"
    with admin_session() as db:
        for table in ("clients", "projects", "resources", "price_tariffs", "quote_headers"):
            total, demo = db.execute(text(counts.format(table)), {"c": company_id}).one()
            assert total > 0 and total == demo, f"{table}: {demo} de {total} marcados como demostración"
    session = Api(app, f"admin@{tag}.test")
    quotes = session.ok(session.get("/quotes"))
    assert len(quotes) >= 3 and all(q["is_demo"] for q in quotes)

    bootstrap.purge_demo(company_id)
    with admin_session() as db:
        for table in ("clients", "projects", "resources", "price_tariffs", "quote_headers", "quote_versions", "actual_costs"):
            assert db.execute(text(f"SELECT count(*) FROM {table} WHERE company_id = :c"), {"c": company_id}).scalar_one() == 0, table
    assert session.ok(session.get("/quotes")) == []
