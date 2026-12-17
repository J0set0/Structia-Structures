"""Casos obligatorios a través de la API: cálculo, materiales, versiones inmutables y emisión."""
from decimal import Decimal as Dec

import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from app.core.db import session_scope

from .conftest import issue_ready, raw_sql


def lock(state):
    return state["version"]["lock_version"]


def vid(state):
    return state["version"]["id"]


# ---- Obligatorios 1 y 2 por API: modo rápido por m² con coeficientes -----------------------------
def test_modo_rapido_800m2_sin_coeficientes(admin, base_data, new_quote):
    s = new_quote(mode="quick_m2", base_catalog_item_id=base_data["est"]["id"], surface_m2="800")
    # 800 m² cae en el tramo 500-2000 (0,95): 48 × 0,95 = 45,60 → 36.480,00
    item = s["items"][0]
    assert item["quantity"] == "800.000000" and item["base_unit_price"] == "48.000000"
    assert item["factor_volume"] == "0.950000"
    assert s["totals"]["subtotal"] == "36480.00"
    # Con los coeficientes a 1: 800 × 48 = 38.400,00 (obligatorio 1)
    s = admin.ok(admin.patch(f"/quote-versions/{vid(s)}/items/{item['id']}", {"factor_volume": "1"}, lock=lock(s)))
    assert s["totals"]["subtotal"] == "38400.00"
    assert s["items"][0]["factors_manual"] is True


def test_modo_rapido_con_tres_coeficientes(admin, base_data, new_quote):
    s = new_quote(mode="quick_m2", base_catalog_item_id=base_data["est"]["id"], surface_m2="800", floors=5,
                  difficulty="alta")
    item = s["items"][0]
    assert (item["factor_volume"], item["factor_floors"], item["factor_difficulty"]) == ("0.950000", "1.050000", "1.100000")
    assert item["unit_price"] == "52.668000"
    assert s["totals"]["subtotal"] == "42134.40"  # obligatorio 2
    assert s["economics"]["total_cost"] == "28800.00"  # 800 × 36 (coste estimado de tarifa)
    # Cambiar el contexto de obra vuelve a resolver los coeficientes.
    s = admin.ok(admin.patch(f"/quote-versions/{vid(s)}", {"difficulty": "media", "floors": 2}, lock=lock(s)))
    assert s["items"][0]["unit_price"] == "45.600000"


# ---- Obligatorio 4 por API ---------------------------------------------------------------------
def test_descuento_global_recalcula_rentabilidad(admin, new_quote):
    s = new_quote(items=[{"description": "Oferta cerrada", "unit": "ud", "quantity": "1", "base_unit_price": "40000",
                          "manual_unit_cost": "27000"}])
    assert s["totals"]["taxable_base"] == "40000.00" and s["economics"]["margin_pct"] == "32.50"
    s = admin.ok(admin.patch(f"/quote-versions/{vid(s)}", {"discount_pct": "5"}, lock=lock(s)))
    assert s["totals"]["discount_total"] == "2000.00" and s["totals"]["taxable_base"] == "38000.00"
    assert s["economics"]["profit"] == "11000.00" and s["economics"]["margin_pct"] == "28.95"
    assert s["economics"]["markup_pct"] == "40.74"  # recargo sobre coste: distinto del margen
    assert s["totals"]["tax_amount"] == "7980.00" and s["totals"]["total"] == "45980.00"


# ---- Obligatorio 5 por API: materiales mixtos ---------------------------------------------------
def test_materiales_cliente_no_imputan_y_excepcion_prevalece(admin, base_data, new_quote):
    s = new_quote(items=[{"catalog_item_id": base_data["pil"]["id"], "quantity": "100"}])
    # 100 m3 × (100 hormigón + 150 acero + 50 mano de obra) = 30.000
    assert s["economics"]["total_cost"] == "30000.00"
    s = admin.ok(admin.put(f"/quote-versions/{vid(s)}/materials", {"assignments": {"type:material": "client"}}, lock=lock(s)))
    assert s["economics"]["total_cost"] == "5000.00"  # solo mano de obra
    assert s["economics"]["client_supplied_value"] == "25000.00"
    assert {o["name"] for o in s["obligations"]} == {"Hormigón", "Acero"}
    # Excepción de partida: el hormigón lo aporta la empresa.
    item = s["items"][0]
    hormigon = next(r for r in item["resources"] if r["name"] == "Hormigón")
    s = admin.ok(admin.put(f"/quote-versions/{vid(s)}/items/{item['id']}/materials",
                           {"assignments": {f"resource:{hormigon['id']}": "livanza"}}, lock=lock(s)))
    assert s["economics"]["total_cost"] == "15000.00"
    assert s["economics"]["client_supplied_value"] == "15000.00"
    res = {r["name"]: r for r in s["items"][0]["resources"]}
    assert res["Hormigón"]["responsible_source"] == "item" and res["Acero"]["responsible_source"] == "global"
    # Responsable pendiente bloquea la emisión.
    s = admin.ok(admin.put(f"/quote-versions/{vid(s)}/items/{item['id']}/materials",
                           {"assignments": {"type:labor": "pending"}}, lock=lock(s)))
    assert any(n["code"] == "RESPONSIBLE_PENDING" and n["severity"] == "blocking" for n in s["notices"])
    r = admin.put(f"/quote-versions/{vid(s)}/materials", {"assignments": {"resource:x": "client"}}, lock=lock(s))
    assert r.status_code == 422


# ---- Obligatorio 6 por API: sin duplicar partidas ni costes ------------------------------------
def test_partida_incluida_en_tarifa_base_no_se_duplica(admin, base_data, new_quote):
    s = new_quote(mode="combined", base_catalog_item_id=base_data["est"]["id"], surface_m2="100",
                  items=[{"catalog_item_id": base_data["pil"]["id"], "quantity": "10"}])
    assert any(n["code"] == "ALREADY_IN_BASE" for n in s["notices"])
    pil = next(i for i in s["items"] if i["code"] == "PIL")
    base = next(i for i in s["items"] if i["code"] == "EST-M2")
    before = Dec(s["totals"]["subtotal"])
    s = admin.ok(admin.patch(f"/quote-versions/{vid(s)}/items/{pil['id']}", {"included_in_base": True}, lock=lock(s)))
    after = Dec(s["totals"]["subtotal"])
    assert after == before - Dec(pil["final_amount"]) == Dec(base["final_amount"])
    assert not any(n["code"] == "ALREADY_IN_BASE" for n in s["notices"])
    # El coste detallado sustituye al estimado de tarifa de la base: no se suman ambos.
    assert s["economics"]["total_cost"] == "3000.00"
    assert next(i for i in s["items"] if i["code"] == "EST-M2")["cost_source"] == "children"


def test_recurso_repetido_en_partida_rechazado(admin, base_data, new_quote):
    s = new_quote(items=[{"description": "X", "unit": "ud", "quantity": "1", "base_unit_price": "10"}])
    rid = base_data["resources"]["acero"]["id"]
    r = admin.put(f"/quote-versions/{vid(s)}/items/{s['items'][0]['id']}/resources",
                  [{"resource_id": rid, "quantity_per_unit": "1"}, {"resource_id": rid, "quantity_per_unit": "2"}], lock=lock(s))
    assert r.status_code == 422 and r.json()["error"]["code"] == "DUPLICATE_RESOURCE"


def test_duplicar_partida_copia_recursos_sin_compartirlos(admin, base_data, new_quote):
    s = new_quote(items=[{"catalog_item_id": base_data["pil"]["id"], "quantity": "10"}])
    s = admin.ok(admin.post(f"/quote-versions/{vid(s)}/items/{s['items'][0]['id']}/duplicate", lock=lock(s)), 201)
    assert len(s["items"]) == 2 and s["economics"]["total_cost"] == "6000.00"
    ids = [r["id"] for i in s["items"] for r in i["resources"]]
    assert len(ids) == len(set(ids)) == 6
    assert any(n["code"] == "DUPLICATE_ITEM" for n in s["notices"])


# ---- Obligatorio 9 por API: entradas inválidas ---------------------------------------------------
@pytest.mark.parametrize("patch", [
    {"quantity": "-1"}, {"base_unit_price": "-5"}, {"discount_pct": "101"}, {"discount_pct": "-1"},
    {"factor_volume": "0"}, {"extras_amount": "-1"}, {"unit": "litros"},
])
def test_valores_invalidos_de_partida(admin, new_quote, patch):
    s = new_quote(items=[{"description": "X", "unit": "ud", "quantity": "1", "base_unit_price": "10"}])
    r = admin.patch(f"/quote-versions/{vid(s)}/items/{s['items'][0]['id']}", patch, lock=lock(s))
    assert r.status_code == 422, r.text


@pytest.mark.parametrize("patch", [
    {"discount_pct": "100.01"}, {"target_margin_pct": "100"}, {"min_margin_pct": "-1"}, {"tax_rate": "101"},
    {"discount_amount": "-1"}, {"validity_days": 0},
])
def test_valores_invalidos_de_version(admin, new_quote, patch):
    s = new_quote()
    assert admin.patch(f"/quote-versions/{vid(s)}", patch, lock=lock(s)).status_code == 422


def test_descuento_de_linea_excesivo_no_se_guarda(admin, new_quote):
    s = new_quote(items=[{"description": "X", "unit": "ud", "quantity": "1", "base_unit_price": "100"}])
    item = s["items"][0]
    r = admin.patch(f"/quote-versions/{vid(s)}/items/{item['id']}", {"discount_amount": "150"}, lock=lock(s))
    assert r.status_code == 422 and r.json()["error"]["code"] == "DISCOUNT_EXCEEDS_AMOUNT"
    again = admin.ok(admin.get(f"/quote-versions/{vid(s)}"))
    assert again["version"]["lock_version"] == lock(s) and again["items"][0]["discount_amount"] == "0.00"


def test_partida_sin_tarifa_no_inventa_precio(admin, base_data, new_quote):
    s = new_quote(items=[{"catalog_item_id": base_data["sin"]["id"], "quantity": "10"}])
    item = s["items"][0]
    assert item["base_unit_price"] is None and item["tariff_status"] == "missing" and item["final_amount"] == "0.00"
    assert any(n["code"] == "PRICE_MISSING" for n in s["notices"])
    s = issue_ready(admin, s)
    r = admin.post(f"/quote-versions/{vid(s)}/issue", lock=lock(s))
    assert r.status_code == 422 and r.json()["error"]["code"] == "ISSUE_BLOCKED"


# ---- Emisión, snapshot, PDF y versionado (obligatorio 7) ------------------------------------------
def test_emision_bloquea_y_tarifas_posteriores_no_alteran(admin, base_data, new_quote):
    s = new_quote(items=[{"catalog_item_id": base_data["mur"]["id"], "quantity": "100"}])
    assert s["totals"]["subtotal"] == "7000.00"
    # Sin validar la fiscalidad no se emite.
    r = admin.post(f"/quote-versions/{vid(s)}/issue", lock=lock(s))
    assert r.status_code == 422 and any(d["code"] == "TAX_NOT_VALIDATED" for d in r.json()["error"]["details"])
    s = issue_ready(admin, s)
    issued = admin.ok(admin.post(f"/quote-versions/{vid(s)}/issue", lock=lock(s)))
    assert issued["version"]["status"] == "issued" and len(issued["version"]["snapshot_hash"]) == 64
    assert issued["can"]["edit"] is False and issued["can"]["new_version"] is True
    quote_id = issued["quote"]["id"]

    # Editar una versión emitida: rechazado por la API...
    r = admin.patch(f"/quote-versions/{vid(s)}", {"discount_pct": "10"}, lock=issued["version"]["lock_version"])
    assert r.status_code == 409 and r.json()["error"]["code"] == "VERSION_LOCKED"
    # ...y por la base de datos, aunque se salte la API (trigger de inmutabilidad).
    company_id = raw_sql("SELECT company_id FROM quote_versions WHERE id = :v", v=vid(s))[0][0]
    for sql in [
        "UPDATE quote_items SET quantity = 1 WHERE version_id = :v",
        "DELETE FROM quote_items WHERE version_id = :v",
        "UPDATE quote_versions SET discount_pct = 50 WHERE id = :v",
        "UPDATE quote_versions SET status = 'draft' WHERE id = :v",
        "UPDATE quote_calculations SET total = 1 WHERE version_id = :v",
        "UPDATE quote_documents SET sha256 = 'x' WHERE version_id = :v",
        "DELETE FROM quote_documents WHERE version_id = :v",
        "DELETE FROM quote_versions WHERE id = :v",
    ]:
        with pytest.raises(DBAPIError) as exc:
            with session_scope(str(company_id)) as db:
                db.execute(text(sql), {"v": vid(s)})
        assert "VERSION_LOCKED" in str(exc.value) or "APPEND_ONLY" in str(exc.value) or "foreign key" in str(exc.value)

    # Se revisa la tarifa (nueva vigencia) y se cambian coeficientes y costes de recursos.
    tariff = base_data["tariffs"]["MUR"]
    r = admin.patch(f"/tariffs/{tariff['id']}", {"base_price": "99"})
    assert r.status_code == 409 and r.json()["error"]["code"] == "TARIFF_IN_USE"  # no se sobrescribe
    new_tariff = admin.ok(admin.post(f"/tariffs/{tariff['id']}/revise", {"base_price": "85", "valid_from": "2021-01-01"}), 201)
    old = admin.ok(admin.get(f"/tariffs/{tariff['id']}"))
    assert old["valid_to"] == "2020-12-31" and old["superseded_by_id"] == new_tariff["id"]
    assert old["base_price"] == "70.000000"  # el histórico se conserva
    base_data["tariffs"]["MUR"] = new_tariff

    # La versión emitida no cambia ni en importes ni en hash.
    after = admin.ok(admin.get(f"/quote-versions/{vid(s)}"))
    assert after["totals"] == issued["totals"] and after["items"][0]["unit_price"] == "70.000000"
    assert after["version"]["snapshot_hash"] == issued["version"]["snapshot_hash"]
    detail = admin.ok(admin.get(f"/quotes/{quote_id}"))
    assert detail["versions"][0]["integrity_ok"] is True
    doc = detail["versions"][0]["documents"][0]

    # El PDF guardado coincide con su hash.
    import hashlib
    pdf = admin.get(f"/quote-versions/{vid(s)}/pdf")
    assert pdf.status_code == 200 and pdf.content[:4] == b"%PDF"
    assert hashlib.sha256(pdf.content).hexdigest() == doc["sha256"] == pdf.headers["x-document-sha256"]

    # Un presupuesto nuevo sí toma la tarifa nueva.
    fresh = new_quote(items=[{"catalog_item_id": base_data["mur"]["id"], "quantity": "100"}])
    assert fresh["totals"]["subtotal"] == "8500.00"

    # Modificar exige una nueva versión; la v1 queda intacta y la v2 conserva sus precios hasta re-tarificar.
    v2 = admin.ok(admin.post(f"/quotes/{quote_id}/versions"), 201)
    assert v2["version"]["version_number"] == 2 and v2["version"]["status"] == "draft"
    assert v2["version"]["parent_version_id"] == vid(s) and v2["totals"]["subtotal"] == "7000.00"
    assert admin.post(f"/quotes/{quote_id}/versions").status_code == 409  # ya hay borrador
    v2 = admin.ok(admin.post(f"/quote-versions/{vid(v2)}/reprice", lock=lock(v2)))
    assert v2["totals"]["subtotal"] == "8500.00"
    v2 = issue_ready(admin, v2)
    v2 = admin.ok(admin.post(f"/quote-versions/{vid(v2)}/issue", lock=lock(v2)))
    detail = admin.ok(admin.get(f"/quotes/{quote_id}"))
    assert [(v["version_number"], v["status"]) for v in detail["versions"]] == [(2, "issued"), (1, "superseded")]
    assert admin.ok(admin.get(f"/quote-versions/{vid(s)}"))["totals"]["subtotal"] == "7000.00"

    # La aceptación queda vinculada a la versión exacta.
    admin.ok(admin.post(f"/quotes/{quote_id}/status", {"status": "sent"}))
    accepted = admin.ok(admin.post(f"/quotes/{quote_id}/status", {"status": "accepted"}))
    assert accepted["status"] == "accepted" and accepted["version_number"] == 2
    detail = admin.ok(admin.get(f"/quotes/{quote_id}"))
    assert detail["quote"]["accepted_version_id"] == vid(v2) and detail["versions"][0]["status"] == "accepted"
    assert admin.post(f"/quotes/{quote_id}/versions").status_code == 409
    assert admin.delete(f"/quotes/{quote_id}").status_code == 409
    project = admin.ok(admin.post(f"/quotes/{quote_id}/convert-to-project", {}))
    obra = admin.ok(admin.get(f"/projects/{project['project_id']}"))
    assert obra["status"] == "won" and obra["contract_amount"] == "8500.00" and obra["awarded_version_id"] == vid(v2)


def test_snapshot_manipulado_se_detecta(admin, base_data, new_quote):
    s = issue_ready(admin, new_quote(items=[{"catalog_item_id": base_data["los"]["id"], "quantity": "10"}]))
    s = admin.ok(admin.post(f"/quote-versions/{vid(s)}/issue", lock=lock(s)))
    from app.models import QuoteVersion
    from app.services.quote_lifecycle import verify_snapshot

    company_id = raw_sql("SELECT company_id FROM quote_versions WHERE id = :v", v=vid(s))[0][0]
    with session_scope(str(company_id)) as db:
        version = db.get(QuoteVersion, vid(s))
        assert verify_snapshot(version)
        tampered = {**version.snapshot, "state": {**version.snapshot["state"], "totals": {"total": "1.00"}}}
        db.expunge(version)
        version.snapshot = tampered
        assert not verify_snapshot(version)


def test_aprobacion_de_descuento(admin, estimator, base_data, new_quote):
    s = new_quote(api=estimator, items=[{"description": "X", "unit": "ud", "quantity": "1", "base_unit_price": "10000",
                                         "manual_unit_cost": "8000"}])
    s = estimator.ok(estimator.patch(f"/quote-versions/{vid(s)}", {"discount_pct": "8", "tax_validated": True}, lock=lock(s)))
    assert s["approval"]["required"] and s["version"]["approval_status"] == "required" and len(s["approval"]["reasons"]) == 2
    r = estimator.post(f"/quote-versions/{vid(s)}/issue", lock=lock(s))
    assert r.status_code == 422 and r.json()["error"]["code"] == "APPROVAL_REQUIRED"
    assert estimator.post(f"/quote-versions/{vid(s)}/approve", {}, lock=lock(s)).status_code == 403
    # El presupuestista no puede cambiarse los límites a sí mismo.
    assert estimator.patch(f"/quote-versions/{vid(s)}", {"max_discount_pct": "50"}, lock=lock(s)).status_code == 403
    s = admin.ok(admin.post(f"/quote-versions/{vid(s)}/approve", {"note": "Cliente estratégico"}, lock=lock(s)))
    assert s["version"]["approval_status"] == "approved"
    # Si cambia el importe, la aprobación deja de valer.
    s = estimator.ok(estimator.patch(f"/quote-versions/{vid(s)}", {"discount_pct": "9"}, lock=lock(s)))
    assert s["version"]["approval_status"] == "required"
    s = admin.ok(admin.post(f"/quote-versions/{vid(s)}/approve", {}, lock=lock(s)))
    s = estimator.ok(estimator.post(f"/quote-versions/{vid(s)}/issue", lock=lock(s)))
    assert s["version"]["status"] == "issued"


def test_tarifa_caducada_bloquea_hasta_confirmar(admin, new_quote):
    cat = admin.ok(admin.post("/catalog", {"code": "CAD-1", "category": "Rampas", "name": "Caducada", "unit": "m2"}), 201)
    admin.ok(admin.post("/tariffs", {"catalog_item_id": cat["id"], "base_price": "10", "valid_from": "2020-01-01",
                                     "valid_to": "2020-12-31"}), 201)
    s = new_quote(items=[{"catalog_item_id": cat["id"], "quantity": "5"}])
    item = s["items"][0]
    assert item["tariff_status"] == "expired" and "caducada" in item["tariff_warning"].lower()
    assert any(n["code"] == "TARIFF_EXPIRED" and n["severity"] == "blocking" for n in s["notices"])
    s = admin.ok(admin.patch(f"/quote-versions/{vid(s)}/items/{item['id']}", {"confirm_price": True}, lock=lock(s)))
    assert s["items"][0]["price_source"] == "manual" and not any(n["code"] == "TARIFF_EXPIRED" for n in s["notices"])


def test_plantillas_copia_bulk_y_reordenacion(admin, base_data, new_quote):
    s = new_quote(items=[
        {"chapter_name": "A", "catalog_item_id": base_data["los"]["id"], "quantity": "10"},
        {"chapter_name": "B", "description": "Libre", "unit": "h", "quantity": "3", "base_unit_price": "30"},
    ])
    assert [c["name"] for c in s["chapters"]] == ["A", "B"]
    ids = [i["id"] for i in s["items"]]
    s = admin.ok(admin.post(f"/quote-versions/{vid(s)}/items/bulk",
                            {"item_ids": ids, "action": "patch", "patch": {"discount_pct": "10"}}, lock=lock(s)))
    assert s["totals"]["subtotal"] == "621.00"  # (600 + 90) × 0,9
    s = admin.ok(admin.post(f"/quote-versions/{vid(s)}/reorder",
                            {"chapters": [s["chapters"][1]["id"], s["chapters"][0]["id"]]}, lock=lock(s)))
    assert [c["name"] for c in s["chapters"]] == ["B", "A"]
    name = f"Plantilla {vid(s)[:8]}"
    tpl = admin.ok(admin.post(f"/quote-versions/{vid(s)}/templates", {"name": name, "keep_quantities": True}), 201)
    assert tpl["items"] == 2
    fresh = new_quote(template_id=tpl["id"])
    assert [i["description"] for i in fresh["items"]] == ["Libre", "Losa maciza"]
    assert fresh["totals"]["subtotal"] == "690.00"  # la plantilla no arrastra descuentos
    copy = admin.ok(admin.post(f"/quotes/{s['quote']['id']}/copy", {}), 201)
    assert copy["quote"]["number"] != s["quote"]["number"] and copy["totals"]["subtotal"] == "621.00"
    assert copy["version"]["tax_validated"] is False
    s = admin.ok(admin.post(f"/quote-versions/{vid(s)}/items/bulk", {"item_ids": ids, "action": "delete"}, lock=lock(s)))
    assert s["items"] == [] and admin.delete(f"/quotes/{s['quote']['id']}").status_code == 204


def test_importar_mediciones_csv(admin, base_data, new_quote):
    s = new_quote()
    csv = ("Capítulo;Código;Descripción;Unidad;Cantidad;Precio\n"
           "Estructura;LOS;;;120,5;\n"
           "Estructura;;Remate especial;ud;2;150,00\n"
           "Estructura;;Sin unidad;;1;10\n"
           "Estructura;LOS;;;abc;\n").encode()
    r = admin.post(f"/quote-versions/{vid(s)}/import", lock=lock(s), files={"file": ("mediciones.csv", csv, "text/csv")})
    data = admin.ok(r)
    assert data["report"]["imported"] == 2 and len(data["report"]["skipped"]) == 2
    assert data["state"]["totals"]["subtotal"] == "7530.00"  # 120,5 × 60 + 2 × 150


def test_vista_previa_no_contiene_costes(admin, base_data, new_quote):
    s = new_quote(items=[{"catalog_item_id": base_data["pil"]["id"], "quantity": "10"}])
    html = admin.get(f"/quote-versions/{vid(s)}/preview?format=detailed")
    assert html.status_code == 200 and "BORRADOR" in html.text and "5.000,00" in html.text
    assert "3.000,00" not in html.text and "Oficial" not in html.text  # ni coste total ni recursos valorados


def test_la_oferta_incrusta_su_tipografia(admin, base_data, new_quote):
    """El documento no depende de las tipografías instaladas en el servidor: Inter viaja incrustada."""
    from app.services.pdf import font_css

    assert font_css().count("@font-face") == 6  # 3 pesos × (latin, latin-ext)
    s = new_quote(items=[{"catalog_item_id": base_data["pil"]["id"], "quantity": "10"}])
    html = admin.get(f"/quote-versions/{vid(s)}/preview")
    assert html.status_code == 200 and "data:font/woff2;base64," in html.text
