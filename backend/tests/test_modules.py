"""Tarifas, importación, CRM, informes y configuración."""
from datetime import date, timedelta

from .conftest import issue_ready, uid


# ------------------------------------------------------------------ tarifas
def test_jerarquia_de_tarifas_por_api(admin, base_data):
    cat = admin.ok(admin.post("/catalog", {"code": f"J-{uid()}", "category": "Vigas", "name": "Viga", "unit": "m3"}), 201)
    client = admin.ok(admin.post("/clients", {"name": f"Cliente {uid()}", "province": "Toledo"}), 201)
    project = admin.ok(admin.post("/projects", {"client_id": client["id"], "name": "Obra jerarquía", "province": "Toledo"}), 201)
    q = f"/tariffs/resolve?catalog_item_id={cat['id']}"

    r = admin.ok(admin.get(q))
    assert r["status"] == "missing" and r["tariff"] is None and r["adjusted_unit_price"] is None

    common = {"catalog_item_id": cat["id"], "valid_from": "2024-01-01"}
    admin.ok(admin.post("/tariffs", {**common, "base_price": "400"}), 201)
    assert admin.ok(admin.get(q + f"&client_id={client['id']}&province=Toledo"))["tariff"]["base_price"] == "400.000000"
    admin.ok(admin.post("/tariffs", {**common, "scope": "province", "province": "Toledo", "base_price": "410"}), 201)
    assert admin.ok(admin.get(q + "&province=toledo"))["tariff"]["scope"] == "province"
    admin.ok(admin.post("/tariffs", {**common, "scope": "client", "client_id": client["id"], "base_price": "390"}), 201)
    assert admin.ok(admin.get(q + f"&client_id={client['id']}&province=Toledo"))["tariff"]["base_price"] == "390.000000"
    admin.ok(admin.post("/tariffs", {**common, "scope": "project", "project_id": project["id"], "base_price": "380"}), 201)
    full = admin.ok(admin.get(q + f"&client_id={client['id']}&project_id={project['id']}&province=Toledo"))
    assert full["tariff"]["scope"] == "project" and full["tariff"]["base_price"] == "380.000000"
    assert any("pendiente de validación" in w for w in full["warnings"])

    # El presupuesto de esa obra toma el precio específico de obra.
    s = admin.ok(admin.post("/quotes", {"client_id": client["id"], "project_id": project["id"], "title": "Jerarquía",
                                        "items": [{"catalog_item_id": cat["id"], "quantity": "2"}]}), 201)
    assert s["items"][0]["base_unit_price"] == "380.000000" and s["version"]["province"] == "Toledo"

    assert admin.post("/tariffs", {**common, "scope": "client", "base_price": "1"}).status_code == 422
    assert admin.post("/tariffs", {**common, "base_price": "-1"}).status_code == 422
    assert admin.post("/tariffs", {**common, "base_price": "1", "valid_to": "2023-01-01"}).status_code == 422


def test_historial_de_vigencias_no_se_sobrescribe(admin):
    cat = admin.ok(admin.post("/catalog", {"code": f"H-{uid()}", "category": "Vigas", "name": "Viga H", "unit": "m3"}), 201)
    t1 = admin.ok(admin.post("/tariffs", {"catalog_item_id": cat["id"], "base_price": "100", "valid_from": "2023-01-01"}), 201)
    # Misma fecha de inicio: no puede pisar la existente.
    r = admin.post("/tariffs", {"catalog_item_id": cat["id"], "base_price": "120", "valid_from": "2023-01-01"})
    assert r.status_code == 409 and r.json()["error"]["code"] == "TARIFF_OVERLAP"
    t2 = admin.ok(admin.post("/tariffs", {"catalog_item_id": cat["id"], "base_price": "110", "valid_from": "2024-01-01"}), 201)
    rows = admin.ok(admin.get(f"/tariffs?catalog_item_id={cat['id']}&sort=valid_from"))
    assert [(r["base_price"], r["valid_from"], r["valid_to"], r["validity"]) for r in rows] == [
        ("100.000000", "2023-01-01", "2023-12-31", "caducada"), ("110.000000", "2024-01-01", None, "vigente")]
    assert rows[0]["superseded_by_id"] == t2["id"]
    q = f"/tariffs/resolve?catalog_item_id={cat['id']}"
    assert admin.ok(admin.get(q + "&on_date=2023-06-01"))["tariff"]["id"] == t1["id"]
    assert admin.ok(admin.get(q))["tariff"]["id"] == t2["id"]
    future = (date.today() + timedelta(days=30)).isoformat()
    t3 = admin.ok(admin.post(f"/tariffs/{t2['id']}/revise", {"base_price": "125", "valid_from": future}), 201)
    assert t3["validity"] == "futura" and admin.ok(admin.get(q))["tariff"]["id"] == t2["id"]
    # Sin uso en presupuestos puede corregirse o eliminarse.
    assert admin.ok(admin.patch(f"/tariffs/{t3['id']}", {"base_price": "126"}))["base_price"] == "126.000000"
    assert admin.delete(f"/tariffs/{t3['id']}").status_code == 204


def test_coeficientes_sin_solapes(admin):
    assert admin.post("/tariff-rules", {"factor_type": "volume", "min_value": "1000", "max_value": "3000",
                                        "factor": "0.9"}).status_code == 409  # solapa con 500-2000
    assert admin.post("/tariff-rules", {"factor_type": "difficulty", "match_value": "ALTA", "factor": "1.3"}).status_code == 409
    assert admin.post("/tariff-rules", {"factor_type": "volume", "factor": "0.9"}).status_code == 422
    assert admin.post("/tariff-rules", {"factor_type": "location", "match_value": "Cuenca", "factor": "0"}).status_code == 422
    rule = admin.ok(admin.post("/tariff-rules", {"factor_type": "volume", "min_value": "2000", "factor": "0.90"}), 201)
    assert admin.delete(f"/tariff-rules/{rule['id']}").status_code == 204


# ------------------------------------------------------------------ importación
def _upload(api, entity, name, content: bytes):
    return api.ok(api.post(f"/imports/{entity}/upload", files={"file": (name, content, "text/csv")}), 201)


def test_importar_clientes_con_duplicados_y_errores(admin):
    tag = uid()
    admin.ok(admin.post("/clients", {"name": "Existente", "tax_id": f"A{tag}"}), 201)
    csv = (f"Nombre;CIF;Correo;Provincia\nNuevo Uno {tag};B{tag};uno@example.com;Madrid\n"
           f"Existente;a{tag};;\n;C{tag};;\nNuevo Dos {tag};;correo-malo;\nNuevo Uno {tag};B{tag};;\n").encode("cp1252")
    up = _upload(admin, "clients", "clientes.csv", csv)
    assert up["total_rows"] == 5 and up["suggested_mapping"]["tax_id"] == "CIF" and up["suggested_mapping"]["name"] == "Nombre"
    preview = admin.ok(admin.post(f"/imports/jobs/{up['job_id']}/preview", {"mapping": up["suggested_mapping"]}))
    assert (preview["valid"], preview["duplicates"], preview["errors"]) == (1, 2, 2)
    assert [r["status"] for r in preview["rows"]] == ["valid", "duplicate", "error", "error", "duplicate"]
    # La previsualización no escribe nada.
    assert admin.ok(admin.get(f"/clients?q=Nuevo Uno {tag}")) == []
    assert admin.post(f"/imports/jobs/{up['job_id']}/preview", {"mapping": {"name": None}}).status_code == 422
    done = admin.ok(admin.post(f"/imports/jobs/{up['job_id']}/commit", {"mapping": up["suggested_mapping"]}))
    assert done["created"] == 1 and len(done["skipped_rows"]) == 4
    assert admin.ok(admin.get(f"/clients?q=Nuevo Uno {tag}"))[0]["tax_id"] == f"B{tag}"
    assert admin.post(f"/imports/jobs/{up['job_id']}/commit", {"mapping": up["suggested_mapping"]}).status_code == 409
    log = admin.ok(admin.get("/imports/jobs"))[0]
    assert log["status"] == "committed" and log["result"]["created"] == 1


def test_importar_tarifas_no_sobrescribe_historico(admin):
    code = f"IMP-{uid()}"
    cat = admin.ok(admin.post("/catalog", {"code": code, "category": "Vigas", "name": "Importable", "unit": "m3"}), 201)
    original = admin.ok(admin.post("/tariffs", {"catalog_item_id": cat["id"], "base_price": "100", "valid_from": "2024-01-01"}), 201)
    csv = (f"Código;Precio;Desde\n{code};1.234,50;01/01/2025\n{code};90;01/01/2023\n{code};100;01/01/2024\n"
           f"NOEXISTE;10;01/01/2025\n{code};abc;01/01/2026\n").encode()
    up = _upload(admin, "tariffs", "tarifas.csv", csv)
    preview = admin.ok(admin.post(f"/imports/jobs/{up['job_id']}/preview", {"mapping": up["suggested_mapping"]}))
    assert [r["status"] for r in preview["rows"]] == ["valid", "error", "duplicate", "error", "error"]
    assert "no se sobrescriben" in preview["rows"][1]["messages"][0]
    done = admin.ok(admin.post(f"/imports/jobs/{up['job_id']}/commit", {"mapping": up["suggested_mapping"]}))
    assert done["created"] == 1
    rows = admin.ok(admin.get(f"/tariffs?catalog_item_id={cat['id']}&sort=valid_from"))
    assert [(r["base_price"], r["valid_to"]) for r in rows] == [("100.000000", "2024-12-31"), ("1234.500000", None)]
    assert rows[0]["id"] == original["id"] and rows[1]["pending_validation"] is True


def test_importar_recursos_xlsx(admin):
    import io

    from openpyxl import Workbook

    tag = uid()
    wb = Workbook()
    ws = wb.active
    ws.append(["Código", "Descripción", "Tipo", "Unidad", "Coste"])
    ws.append([f"R1-{tag}", "Hormigón HA-30", "Material", "m³", 82.35])
    ws.append([f"R2-{tag}", "Peón", "Mano de obra", "horas", 19])
    ws.append([f"R3-{tag}", "Raro", "Otro", "litros", -5])
    buffer = io.BytesIO()
    wb.save(buffer)
    up = admin.ok(admin.post("/imports/resources/upload", files={"file": ("recursos.xlsx", buffer.getvalue())}), 201)
    done = admin.ok(admin.post(f"/imports/jobs/{up['job_id']}/commit", {"mapping": up["suggested_mapping"]}))
    assert done["created"] == 2 and done["errors"] == 1
    rows = {r["code"]: r for r in admin.ok(admin.get(f"/resources?q={tag}"))}
    assert rows[f"R1-{tag}"]["unit_cost"] == "82.350000" and rows[f"R1-{tag}"]["unit"] == "m3"
    assert rows[f"R2-{tag}"]["type"] == "labor" and rows[f"R2-{tag}"]["pending_validation"] is True
    assert admin.post("/imports/resources/upload", files={"file": ("x.pdf", b"%PDF")}).status_code == 422


# ------------------------------------------------------------------ CRM, informes y costes reales
def test_ciclo_comercial_completo(admin, base_data, new_quote):
    project = admin.ok(admin.post("/projects", {"client_id": base_data["client"]["id"], "name": f"Obra {uid()}",
                                                "surface_m2": "100"}), 201)
    s = new_quote(project_id=project["id"], items=[{"catalog_item_id": base_data["los"]["id"], "quantity": "100"}])
    qid = s["quote"]["id"]
    assert admin.ok(admin.get(f"/projects/{project['id']}"))["status"] == "quoting"
    # No puede marcarse como enviada sin emitir; ni saltarse estados.
    r = admin.post(f"/quotes/{qid}/status", {"status": "sent"})
    assert r.status_code == 409 and r.json()["error"]["code"] == "NOT_ISSUED"
    assert admin.post(f"/quotes/{qid}/status", {"status": "accepted"}).status_code == 409
    s = issue_ready(admin, s)
    admin.ok(admin.post(f"/quote-versions/{s['version']['id']}/issue", lock=s["version"]["lock_version"]))
    assert admin.ok(admin.get(f"/quotes/{qid}"))["quote"]["status"] == "preparing"
    admin.ok(admin.post(f"/quotes/{qid}/status", {"status": "sent", "note": "Enviada por correo"}))
    admin.ok(admin.post(f"/quotes/{qid}/status", {"status": "negotiation"}))

    task = admin.ok(admin.post("/crm/activities", {"quote_id": qid, "type": "task", "subject": "Llamar al cliente",
                                                   "due_at": "2020-01-01T09:00:00Z"}), 201)
    call = admin.ok(admin.post("/crm/activities", {"quote_id": qid, "type": "call", "subject": "Primera llamada"}), 201)
    assert task["completed_at"] is None and call["completed_at"] is not None and call["client_id"] == base_data["client"]["id"]
    dash = admin.ok(admin.get("/dashboard"))
    assert any(t["activity_id"] == task["id"] for t in dash["tasks"])
    admin.ok(admin.post(f"/crm/activities/{task['id']}/complete", {"outcome": "Acepta"}))
    assert not any(t.get("activity_id") == task["id"] for t in admin.ok(admin.get("/dashboard"))["tasks"])

    pipeline = {c["status"]: c for c in admin.ok(admin.get("/crm/pipeline"))}
    assert any(q["id"] == qid for q in pipeline["negotiation"]["quotes"])
    before = admin.ok(admin.get("/dashboard"))
    admin.ok(admin.post(f"/quotes/{qid}/status", {"status": "accepted"}))
    after = admin.ok(admin.get("/dashboard"))
    assert after["won_count"] == before["won_count"] + 1
    assert float(after["contracted_amount"]) == float(before["contracted_amount"]) + 6000
    obra = admin.ok(admin.get(f"/projects/{project['id']}"))
    assert obra["status"] == "won" and obra["contract_amount"] == "6000.00"
    history = admin.ok(admin.get(f"/quotes/{qid}"))["status_history"]
    assert [h["to_status"] for h in history] == ["accepted", "negotiation", "sent", "preparing", "draft"]
    assert history[2]["note"] == "Enviada por correo" and history[0]["changed_by_name"] == "Admin a"

    # Costes reales frente a previstos (previsto: 100 × 45 = 4.500).
    admin.ok(admin.post("/actual-costs", {"project_id": project["id"], "category": "labor", "description": "Cuadrilla",
                                          "cost_date": "2026-01-15", "amount": "3000"}), 201)
    admin.ok(admin.post("/actual-costs", {"project_id": project["id"], "category": "material", "description": "Tablero",
                                          "cost_date": "2026-01-20", "quantity": "100", "unit_cost": "20.005"}), 201)
    assert admin.post("/actual-costs", {"project_id": project["id"], "category": "labor", "description": "x",
                                        "cost_date": "2026-01-15"}).status_code == 422
    row = admin.ok(admin.get(f"/reports/profitability?project_id={project['id']}"))[0]
    assert row["contract_amount"] == "6000.00" and row["estimated_cost"] == "4500.00"
    assert row["actual_cost"] == "5000.50" and row["cost_deviation"] == "500.50" and row["cost_deviation_pct"] == "11.12"
    assert row["estimated_margin_pct"] == "25.00" and row["actual_margin_pct"] == "16.66"
    conv = admin.ok(admin.get("/reports/conversion?group_by=client"))
    assert any(r["won"] >= 1 and r["conversion_rate"] is not None for r in conv)


def test_rechazo_y_caducidad(admin, base_data, new_quote):
    s = issue_ready(admin, new_quote(items=[{"catalog_item_id": base_data["los"]["id"], "quantity": "1"}]))
    admin.ok(admin.post(f"/quote-versions/{s['version']['id']}/issue", lock=s["version"]["lock_version"]))
    qid = s["quote"]["id"]
    admin.ok(admin.post(f"/quotes/{qid}/status", {"status": "sent"}))
    assert admin.ok(admin.post("/crm/expire-overdue"))["expired"] == 0  # aún dentro de validez
    lost = admin.ok(admin.post(f"/quotes/{qid}/status", {"status": "rejected", "lost_reason": "Precio"}))
    assert lost["status"] == "rejected" and lost["lost_reason"] == "Precio" and lost["probability"] == 0
    reopened = admin.ok(admin.post(f"/quotes/{qid}/status", {"status": "negotiation"}))
    assert reopened["lost_reason"] is None


# ------------------------------------------------------------------ configuración y maestros
def test_parametros_de_empresa_se_aplican_a_presupuestos_nuevos(admin, base_data, new_quote):
    cfg = admin.ok(admin.get("/company"))["settings"]
    assert cfg["parameters_validated"] is False  # nacen pendientes de validación
    assert admin.put("/company/settings", {**cfg, "min_margin_pct": "40", "target_margin_pct": "30"}).status_code == 422
    assert admin.put("/company/settings", {**cfg, "target_margin_pct": "100"}).status_code == 422
    existing = new_quote()
    updated = admin.ok(admin.put("/company/settings", {**cfg, "quote_prefix": "ZZ", "indirect_cost_pct": "10",
                                                       "default_tax_mode": "inversion_sujeto_pasivo",
                                                       "default_tax_rate": "0", "parameters_validated": True}))
    try:
        assert updated["settings"]["parameters_validated"] is True
        s = new_quote(items=[{"catalog_item_id": base_data["los"]["id"], "quantity": "100"}])
        assert s["quote"]["number"].startswith("ZZ-") and s["version"]["indirect_cost_pct"] == "10.0000"
        assert s["economics"]["indirect_cost"] == "450.00" and s["economics"]["total_cost"] == "4950.00"
        assert s["totals"]["tax_amount"] == "0.00" and "84.Uno.2" in s["totals"]["tax_legal_note"]
        # Cambiar el régimen fiscal exige volver a validar.
        s = issue_ready(admin, s)
        s = admin.ok(admin.patch(f"/quote-versions/{s['version']['id']}", {"tax_mode": "iva_reducido"},
                                 lock=s["version"]["lock_version"]))
        assert s["version"]["tax_rate"] == "10.0000" and s["version"]["tax_validated"] is False
        assert s["totals"]["tax_amount"] == "600.00"
        # Los presupuestos anteriores conservan sus parámetros.
        assert admin.ok(admin.get(f"/quote-versions/{existing['version']['id']}"))["version"]["indirect_cost_pct"] == "0.0000"
    finally:
        admin.ok(admin.put("/company/settings", cfg))


def test_maestros_borrado_seguro_y_duplicados(admin, base_data):
    assert admin.post("/catalog", {"code": "LOS", "category": "x", "name": "dup", "unit": "m2"}).status_code == 409
    assert admin.post("/resources", {"code": "HA25", "name": "dup", "type": "material", "unit": "m3", "unit_cost": "1"}).status_code == 409
    assert admin.post("/clients", {"name": "Otro", "tax_id": "b 11111111"}).status_code == 409
    assert admin.post("/resources", {"code": "X", "name": "x", "type": "material", "unit": "m3", "unit_cost": "-1"}).status_code == 422
    # En uso: se desactiva en lugar de borrarse.
    assert admin.delete(f"/resources/{base_data['resources']['acero']['id']}").status_code == 204
    acero = admin.ok(admin.get(f"/resources/{base_data['resources']['acero']['id']}"))
    assert acero["is_active"] is False
    admin.ok(admin.patch(f"/resources/{acero['id']}", {"is_active": True}))
    client = admin.ok(admin.post("/clients", {"name": f"Temporal {uid()}"}), 201)
    contact = admin.ok(admin.post(f"/clients/{client['id']}/contacts", {"name": "Ana", "is_primary": True}), 201)
    admin.ok(admin.post(f"/clients/{client['id']}/contacts", {"name": "Luis", "is_primary": True}), 201)
    detail = admin.ok(admin.get(f"/clients/{client['id']}"))
    assert [(c["name"], c["is_primary"]) for c in detail["contacts"]] == [("Luis", True), ("Ana", False)]
    assert admin.delete(f"/clients/{client['id']}/contacts/{contact['id']}").status_code == 204
    assert admin.delete(f"/clients/{client['id']}").status_code == 204
    assert admin.get(f"/clients/{client['id']}").status_code == 404
    page = admin.get("/clients?page=1&page_size=1&sort=-name").json()
    assert len(page["data"]) == 1 and page["meta"]["total"] >= 1 and page["meta"]["pages"] == page["meta"]["total"]


def test_openapi_documenta_la_api(app):
    schema = app.openapi()
    assert len(schema["paths"]) > 70
    assert all(op.get("summary") for path in schema["paths"].values() for op in path.values())
