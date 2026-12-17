"""Pruebas del motor económico (puro). Incluye los casos obligatorios 1-6, 9 y 10."""
from datetime import date
from decimal import Decimal as Dec

import pytest

from app.domain.calculator import (
    ItemInput,
    QuoteInput,
    ResourceInput,
    adjusted_unit_price,
    calculate_quote,
    line_amount,
    max_discount_pct_for_margin,
    negotiation_scenarios,
)
from app.domain.margins import (
    apply_discount,
    margin_on_sale_pct,
    markup_on_cost_pct,
    price_for_margin,
    profit,
)
from app.domain.money import D, DomainError, money, unit6
from app.domain.tariffs import (
    FactorContext,
    FactorRule,
    Factors,
    TariffCandidate,
    TariffContext,
    resolve_factors,
    resolve_tariff,
)
from app.domain.taxes import compute_tax


def res(key, cost_total, rtype="material"):
    """Recurso cuyo coste total para cantidad 1 es ``cost_total``."""
    return ResourceInput(key=key, type=rtype, name=key, unit="ud", quantity_per_unit=Dec("1"), unit_cost=Dec(cost_total))


# ---- Obligatorio 1 -----------------------------------------------------------
def test_1_importe_base_800m2_a_48():
    assert line_amount(Dec("800"), Dec("48")) == Dec("38400.00")
    r = calculate_quote(QuoteInput(items=(ItemInput("a", "Estructura", "m2", Dec("800"), Dec("48")),), tax_rate=Dec("21")))
    assert r.subtotal == Dec("38400.00")


# ---- Obligatorio 2 -----------------------------------------------------------
def test_2_precio_ajustado_por_factores():
    f = Factors(volume=Dec("0.95"), floors=Dec("1.05"), difficulty=Dec("1.10"), location=Dec("1"))
    price = adjusted_unit_price(Dec("48"), f)
    assert price == Dec("52.668000")
    assert line_amount(Dec("800"), price) == Dec("42134.40")
    r = calculate_quote(QuoteInput(items=(ItemInput("a", "Estructura", "m2", Dec("800"), Dec("48"), factors=f),)))
    assert r.items[0].unit_price == Dec("52.668000")
    assert r.subtotal == Dec("42134.40")


# ---- Obligatorio 3 -----------------------------------------------------------
def test_3_venta_objetivo_por_margen():
    assert price_for_margin(Dec("27000"), Dec("25")) == Dec("36000.00")
    assert profit(Dec("36000"), Dec("27000")) == Dec("9000.00")
    assert margin_on_sale_pct(Dec("36000"), Dec("27000")) == Dec("25.00")
    # Margen y recargo son magnitudes distintas: 25 % de margen = 33,33 % de recargo.
    assert markup_on_cost_pct(Dec("36000"), Dec("27000")) == Dec("33.33")


# ---- Obligatorio 4 -----------------------------------------------------------
def test_4_descuento_5_por_ciento():
    discount, net = apply_discount(Dec("40000"), Dec("5"))
    assert (discount, net) == (Dec("2000.00"), Dec("38000.00"))
    r = calculate_quote(QuoteInput(
        items=(ItemInput("a", "Oferta", "ud", Dec("1"), Dec("40000"), manual_unit_cost=Dec("30000")),),
        discount_pct=Dec("5"),
    ))
    assert r.taxable_base == Dec("38000.00")
    # El descuento recalcula la rentabilidad: 8.000 / 38.000.
    assert r.profit == Dec("8000.00")
    assert r.margin_pct == Dec("21.05")


# ---- Obligatorio 5 -----------------------------------------------------------
def test_5_materiales_cliente_no_imputan_coste():
    item = ItemInput(
        "a", "Forjado", "ud", Dec("1"), Dec("40000"),
        resources=(res("hormigon", "10000"), res("acero", "15000")),
        overrides={"resource:acero": "client"},
    )
    r = calculate_quote(QuoteInput(items=(item,)))
    assert r.direct_cost == Dec("10000.00")
    assert r.total_cost == Dec("10000.00")
    assert r.client_supplied_value == Dec("15000.00")  # se conserva como obligación contractual
    by_key = {x.key: x for x in r.items[0].resources}
    assert by_key["acero"].bucket == "client" and by_key["acero"].responsible == "client"


def test_5b_excepcion_de_partida_prevalece_sobre_global():
    a = ItemInput("a", "A", "ud", Dec("1"), Dec("100"), resources=(res("m1", "10"),))
    b = ItemInput("b", "B", "ud", Dec("1"), Dec("100"), resources=(res("m2", "20"),), overrides={"type:material": "livanza"})
    r = calculate_quote(QuoteInput(items=(a, b), global_assignments={"type:material": "client"}))
    assert r.direct_cost == Dec("20.00")
    assert r.client_supplied_value == Dec("10.00")
    assert r.items[1].resources[0].responsible_source == "item"


# ---- Obligatorio 6 -----------------------------------------------------------
def test_6_sin_doble_contabilizacion_de_costes():
    item = ItemInput(
        "a", "Muro", "m3", Dec("10"), Dec("300"),
        resources=(
            res("mat", "50"), res("mo", "30", "labor"), res("sub", "20", "subcontract"),
            res("grua", "5", "machinery"), res("cli", "7"), res("exc", "3"),
        ),
        overrides={"resource:grua": "subcontractor", "resource:cli": "client", "resource:exc": "not_included"},
    )
    r = calculate_quote(QuoteInput(items=(item,), indirect_cost_pct=Dec("10")))
    assert r.direct_cost == Dec("800.00")  # mat + mo
    assert r.subcontract_cost == Dec("250.00")  # sub + grúa, fuera de directos
    assert r.indirect_cost == Dec("105.00")
    assert r.total_cost == Dec("1155.00")
    # Cada recurso está en un único cubo y la suma de cubos = suma de recursos.
    all_amounts = sum(x.amount for x in r.items[0].resources)
    assert all_amounts == r.direct_cost + r.subcontract_cost + r.client_supplied_value + r.excluded_value
    assert sum(r.cost_by_type.values()) == r.direct_cost + r.subcontract_cost


def test_6b_recurso_duplicado_en_partida_se_rechaza():
    item = ItemInput("a", "X", "ud", Dec("1"), Dec("10"), resources=(res("m", "1"), res("m", "1")))
    with pytest.raises(DomainError) as e:
        calculate_quote(QuoteInput(items=(item,)))
    assert e.value.code == "DUPLICATE_RESOURCE"


def test_6c_partida_ya_incluida_en_tarifa_base():
    base = ItemInput("base", "Estructura completa", "m2", Dec("800"), Dec("48"), catalog_code="EST-M2",
                     covers_codes=("PIL", "FOR"), estimated_unit_cost=Dec("36"))
    extra = ItemInput("x", "Pilares", "m3", Dec("50"), Dec("400"), catalog_code="PIL")
    r = calculate_quote(QuoteInput(items=(base, extra)))
    assert any(n.code == "ALREADY_IN_BASE" and n.severity == "blocking" for n in r.notices)
    # Marcada como incluida: no vende ni duplica importe.
    incl = ItemInput("x", "Pilares", "m3", Dec("50"), Dec("400"), catalog_code="PIL", included_in_base=True)
    r2 = calculate_quote(QuoteInput(items=(base, incl)))
    assert r2.subtotal == Dec("38400.00")
    assert not r2.blocking
    # Confirmada como adicional: se cobra y no bloquea.
    ack = ItemInput("x", "Pilares", "m3", Dec("50"), Dec("400"), catalog_code="PIL", duplicate_ack=True)
    r3 = calculate_quote(QuoteInput(items=(base, ack)))
    assert r3.subtotal == Dec("58400.00") and not r3.blocking


def test_6d_coste_base_estimado_no_se_suma_al_detalle_incluido():
    base = ItemInput("base", "Estructura completa", "m2", Dec("800"), Dec("48"), catalog_code="EST-M2",
                     covers_codes=("PIL",), estimated_unit_cost=Dec("36"))
    r0 = calculate_quote(QuoteInput(items=(base,)))
    assert r0.total_cost == Dec("28800.00")
    incl = ItemInput("x", "Pilares", "m3", Dec("50"), None, catalog_code="PIL", included_in_base=True,
                     resources=(res("h", "100"),))
    r = calculate_quote(QuoteInput(items=(base, incl)))
    assert r.total_cost == Dec("5000.00")  # solo el detalle; la estimación de tarifa se descarta
    assert r.items[0].cost_source == "children"


def test_6d2_detalle_incluido_sin_medir_no_borra_la_estimacion():
    """Una partida incluida todavía sin cantidad no puede dejar la base sin coste (margen falso del 100 %)."""
    base = ItemInput("base", "Estructura completa", "m2", Dec("800"), Dec("48"), catalog_code="EST-M2",
                     covers_codes=("PIL",), estimated_unit_cost=Dec("36"))
    sin_medir = ItemInput("x", "Pilares", "m3", Dec("0"), None, catalog_code="PIL", included_in_base=True,
                          resources=(res("h", "100"),))
    r = calculate_quote(QuoteInput(items=(base, sin_medir)))
    assert r.items[0].cost_source == "estimated"
    assert r.total_cost == Dec("28800.00")
    assert r.margin_pct == Dec("25.00")


def test_6d3_partida_con_importe_y_sin_coste_avisa():
    """Sin coste no hay margen fiable: se avisa y el coste se marca como incompleto, tenga el origen que tenga."""
    sin_origen = ItemInput("a", "Estructura completa", "m2", Dec("800"), Dec("48"))
    coste_cero = ItemInput("b", "Muro", "m2", Dec("10"), Dec("60"), manual_unit_cost=Dec("0"))
    recursos_cero = ItemInput("c", "Losa", "m2", Dec("10"), Dec("60"), resources=(res("gratis", "0"),))
    for item in (sin_origen, coste_cero, recursos_cero):
        r = calculate_quote(QuoteInput(items=(item,)))
        assert r.cost_complete is False, item.key
        assert [n.code for n in r.notices if n.item_key == item.key].count("COST_MISSING") == 1, item.key
    # Lo aportado por el cliente no es «sin coste»: es una obligación suya valorada.
    cliente = ItemInput("d", "Losa", "m2", Dec("10"), Dec("60"), resources=(res("acero", "100"),))
    r = calculate_quote(QuoteInput(items=(cliente,), global_assignments={"type:material": "client"}))
    assert r.cost_complete is True and r.client_supplied_value == Dec("1000.00") and r.total_cost == Dec("0.00")


def test_6e_partida_de_catalogo_repetida_avisa():
    a = ItemInput("a", "Pilares P1", "m3", Dec("1"), Dec("1"), catalog_code="PIL")
    b = ItemInput("b", "Pilares P2", "m3", Dec("1"), Dec("1"), catalog_code="PIL")
    r = calculate_quote(QuoteInput(items=(a, b)))
    assert [n.code for n in r.notices].count("DUPLICATE_ITEM") == 1


def test_6f_claves_de_partida_duplicadas():
    a = ItemInput("a", "A", "ud", Dec("1"), Dec("1"))
    with pytest.raises(DomainError):
        calculate_quote(QuoteInput(items=(a, a)))


# ---- Obligatorio 9: cero, negativos, descuentos excesivos, márgenes inválidos --
def test_9_cantidad_cero():
    r = calculate_quote(QuoteInput(items=(ItemInput("a", "A", "m2", Dec("0"), Dec("48")),)))
    assert r.subtotal == Dec("0.00") and r.total == Dec("0.00")
    assert r.margin_pct is None and r.markup_pct is None
    assert any(n.code == "ZERO_QUANTITY" for n in r.notices)


def test_9_presupuesto_vacio():
    r = calculate_quote(QuoteInput(items=()))
    assert r.subtotal == r.total_cost == Dec("0.00")


@pytest.mark.parametrize("kwargs,code", [
    ({"quantity": Dec("-1"), "base_unit_price": Dec("10")}, "NEGATIVE_QUANTITY"),
    ({"quantity": Dec("1"), "base_unit_price": Dec("-10")}, "NEGATIVE_PRICE"),
    ({"quantity": Dec("1"), "base_unit_price": Dec("10"), "manual_unit_cost": Dec("-1")}, "NEGATIVE_COST"),
    ({"quantity": Dec("1"), "base_unit_price": Dec("10"), "extras_amount": Dec("-1")}, "NEGATIVE_EXTRAS"),
    ({"quantity": Dec("1"), "base_unit_price": Dec("10"), "discount_pct": Dec("101")}, "INVALID_DISCOUNT"),
    ({"quantity": Dec("1"), "base_unit_price": Dec("10"), "discount_pct": Dec("-1")}, "INVALID_DISCOUNT"),
    ({"quantity": Dec("1"), "base_unit_price": Dec("10"), "discount_amount": Dec("11")}, "DISCOUNT_EXCEEDS_AMOUNT"),
])
def test_9_entradas_invalidas_de_partida(kwargs, code):
    with pytest.raises(DomainError) as e:
        calculate_quote(QuoteInput(items=(ItemInput(key="a", description="A", unit="ud", **kwargs),)))
    assert e.value.code == code


def test_9_descuentos_excesivos():
    with pytest.raises(DomainError):
        apply_discount(Dec("100"), Dec("100.01"))
    with pytest.raises(DomainError):
        apply_discount(Dec("100"), Dec("0"), Dec("100.01"))
    assert apply_discount(Dec("100"), Dec("100")) == (Dec("100.00"), Dec("0.00"))
    # En un presupuesto, un descuento global fijo mayor que el subtotal bloquea la emisión.
    r = calculate_quote(QuoteInput(items=(ItemInput("a", "A", "ud", Dec("1"), Dec("100")),), discount_amount=Dec("150")))
    assert r.taxable_base == Dec("0.00")
    assert any(n.code == "DISCOUNT_EXCEEDS_AMOUNT" and n.severity == "blocking" for n in r.notices)
    with pytest.raises(DomainError):
        calculate_quote(QuoteInput(items=(), discount_pct=Dec("120")))


@pytest.mark.parametrize("margin", ["100", "150", "-5"])
def test_9_margenes_invalidos(margin):
    with pytest.raises(DomainError) as e:
        price_for_margin(Dec("1000"), Dec(margin))
    assert e.value.code == "INVALID_MARGIN"


def test_9_margen_cero_y_coste_cero():
    assert price_for_margin(Dec("1000"), Dec("0")) == Dec("1000.00")
    assert price_for_margin(Dec("0"), Dec("25")) == Dec("0.00")
    with pytest.raises(DomainError):
        price_for_margin(Dec("-1"), Dec("25"))


def test_9_float_prohibido():
    with pytest.raises(DomainError):
        D(0.1)
    with pytest.raises(DomainError):
        D("abc")
    with pytest.raises(DomainError):
        D("NaN")


def test_9_factor_invalido():
    with pytest.raises(DomainError):
        Factors(volume=Dec("0"))
    with pytest.raises(DomainError):
        Factors(floors=Dec("-1"))


def test_9_venta_bajo_coste_y_aprobaciones():
    item = ItemInput("a", "A", "ud", Dec("1"), Dec("10000"), manual_unit_cost=Dec("8000"))
    r = calculate_quote(QuoteInput(items=(item,), discount_pct=Dec("12"), min_margin_pct=Dec("15"),
                                   target_margin_pct=Dec("25"), max_discount_pct=Dec("10")))
    assert r.taxable_base == Dec("8800.00")
    assert r.min_price == Dec("9411.76") and r.target_price == Dec("10666.67")
    assert r.below_min_price and r.requires_approval and len(r.approval_reasons) == 2
    r2 = calculate_quote(QuoteInput(items=(item,), discount_pct=Dec("30")))
    assert any(n.code == "SELLING_AT_LOSS" for n in r2.notices)
    assert r2.profit == Dec("-1000.00") and r2.margin_pct == Dec("-14.29")


def test_9_responsable_pendiente_bloquea_y_se_imputa():
    item = ItemInput("a", "A", "ud", Dec("1"), Dec("100"), resources=(res("m", "40"),), overrides={"*": "pending"})
    r = calculate_quote(QuoteInput(items=(item,)))
    assert r.direct_cost == Dec("40.00") and r.pending_value == Dec("40.00")
    assert any(n.code == "RESPONSIBLE_PENDING" for n in r.blocking)


def test_9_partida_sin_precio_bloquea():
    r = calculate_quote(QuoteInput(items=(ItemInput("a", "A", "ud", Dec("3"), None),)))
    assert r.subtotal == Dec("0.00")
    assert any(n.code == "PRICE_MISSING" for n in r.blocking)


# ---- Obligatorio 10: redondeos e impuestos ------------------------------------
def test_10_redondeo_half_up_a_dos_decimales():
    assert money("2.345") == Dec("2.35")
    assert money("2.344999") == Dec("2.34")
    assert money("-2.345") == Dec("-2.35")
    assert money("0.005") == Dec("0.01")  # el redondeo bancario daría 0.00
    assert unit6("1.0000005") == Dec("1.000001")


def test_10_seis_decimales_en_unitarios_y_dos_en_importes():
    f = Factors(volume=Dec("0.973"), floors=Dec("1.037"), difficulty=Dec("1.113"), location=Dec("1.021"))
    price = adjusted_unit_price(Dec("47.35"), f)
    assert price == Dec("54.291581")  # 47,35 × 1,1466014933… = 54,2915807… a 6 decimales
    assert line_amount(Dec("123.456"), price) == Dec("6702.62")


def test_10_total_es_suma_de_lineas_redondeadas():
    items = tuple(ItemInput(str(i), "L", "m2", Dec("0.333"), Dec("10.005")) for i in range(3))
    r = calculate_quote(QuoteInput(items=items, tax_rate=Dec("21")))
    assert [x.final_amount for x in r.items] == [Dec("3.33")] * 3
    assert r.subtotal == Dec("9.99")
    assert r.tax.tax_amount == Dec("2.10") and r.total == Dec("12.09")


def test_10_impuestos_por_regimen():
    assert compute_tax(Dec("38000"), "iva_general", Dec("21")).total == Dec("45980.00")
    assert compute_tax(Dec("38000"), "iva_reducido", Dec("10")).tax_amount == Dec("3800.00")
    isp = compute_tax(Dec("38000"), "inversion_sujeto_pasivo", Dec("0"))
    assert isp.tax_amount == Dec("0.00") and isp.total == Dec("38000.00")
    assert compute_tax(Dec("0.05"), "custom", Dec("7")).tax_amount == Dec("0.00")
    assert compute_tax(Dec("0.08"), "custom", Dec("7")).tax_amount == Dec("0.01")
    for mode, rate in [("inversion_sujeto_pasivo", "21"), ("exento", "10"), ("iva_general", "-1"), ("otro", "21")]:
        with pytest.raises(DomainError):
            compute_tax(Dec("100"), mode, Dec(rate))


def test_10_base_impuesto_y_total_separados():
    item = ItemInput("a", "A", "m2", Dec("800"), Dec("48"))
    r = calculate_quote(QuoteInput(items=(item,), discount_pct=Dec("5"), tax_mode="iva_general", tax_rate=Dec("21")))
    assert (r.subtotal, r.discount_total, r.taxable_base) == (Dec("38400.00"), Dec("1920.00"), Dec("36480.00"))
    assert (r.tax.tax_amount, r.total) == (Dec("7660.80"), Dec("44140.80"))


# ---- Tarifas -----------------------------------------------------------------
TODAY = date(2026, 6, 1)


def tar(id, scope, price, vf=date(2026, 1, 1), vt=None, **kw):
    return TariffCandidate(id=id, scope=scope, base_price=Dec(price), valid_from=vf, valid_to=vt, **kw)


def test_tarifa_jerarquia_obra_cliente_provincia_general():
    cands = [
        tar("g", "general", "48"), tar("p", "province", "50", province="Madrid"),
        tar("c", "client", "46", client_id="C1"), tar("o", "project", "45", project_id="P1"),
    ]
    assert resolve_tariff(cands, TariffContext(TODAY, "P1", "C1", "Madrid")).tariff.id == "o"
    assert resolve_tariff(cands, TariffContext(TODAY, "P2", "C1", "Madrid")).tariff.id == "c"
    assert resolve_tariff(cands, TariffContext(TODAY, None, "C9", "madrid ")).tariff.id == "p"
    assert resolve_tariff(cands, TariffContext(TODAY, None, None, "Toledo")).tariff.id == "g"


def test_tarifa_inexistente_no_inventa_precio():
    r = resolve_tariff([], TariffContext(TODAY))
    assert r.status == "missing" and r.tariff is None and r.warnings
    r = resolve_tariff([tar("c", "client", "46", client_id="C1")], TariffContext(TODAY, client_id="C2"))
    assert r.status == "missing"


def test_tarifa_caducada_avisa():
    r = resolve_tariff([tar("g", "general", "48", date(2025, 1, 1), date(2025, 12, 31))], TariffContext(TODAY))
    assert r.status == "expired" and r.tariff.id == "g" and "caducada" in r.warnings[0].lower()


def test_tarifa_vigente_general_frente_a_cliente_caducada():
    cands = [tar("g", "general", "48"), tar("c", "client", "46", date(2025, 1, 1), date(2025, 12, 31), client_id="C1")]
    r = resolve_tariff(cands, TariffContext(TODAY, client_id="C1"))
    assert r.status == "ok" and r.tariff.id == "g" and r.warnings


def test_tarifa_historial_de_vigencias():
    cands = [tar("v1", "general", "45", date(2025, 1, 1), date(2025, 12, 31)), tar("v2", "general", "48", date(2026, 1, 1))]
    assert resolve_tariff(cands, TariffContext(date(2025, 6, 1))).tariff.id == "v1"
    assert resolve_tariff(cands, TariffContext(TODAY)).tariff.id == "v2"
    assert resolve_tariff([tar("f", "general", "50", date(2027, 1, 1))], TariffContext(TODAY)).status == "missing"


def test_factores_por_reglas():
    rules = [
        FactorRule("volume", Dec("1.00"), Dec("0"), Dec("500")),
        FactorRule("volume", Dec("0.95"), Dec("500"), Dec("2000")),
        FactorRule("volume", Dec("0.90"), Dec("2000"), None),
        FactorRule("floors", Dec("1.05"), Dec("4"), None),
        FactorRule("difficulty", Dec("1.10"), match_value="alta"),
        FactorRule("location", Dec("1.08"), match_value="Baleares"),
        FactorRule("difficulty", Dec("1.20"), match_value="alta", tariff_id="T2"),
    ]
    f = resolve_factors(rules, FactorContext(Dec("800"), 5, "alta", "Madrid"), "T1")
    assert (f.volume, f.floors, f.difficulty, f.location) == (Dec("0.95"), Dec("1.05"), Dec("1.10"), Dec("1"))
    assert adjusted_unit_price(Dec("48"), f) == Dec("52.668000")
    # Límite superior exclusivo; reglas propias de tarifa sustituyen a las globales.
    assert resolve_factors(rules, FactorContext(Dec("2000"), 1, None, None)).volume == Dec("0.90")
    assert resolve_factors(rules, FactorContext(Dec("800"), 5, "alta", None), "T2").difficulty == Dec("1.20")
    # Sin datos de obra no se aplica ajuste alguno.
    assert resolve_factors(rules, FactorContext()).combined == Dec("1.000000")


# ---- Negociación ---------------------------------------------------------------
def test_negociacion_descuento_maximo_y_escenarios():
    assert max_discount_pct_for_margin(Dec("40000"), Dec("27000"), Dec("25")) == Dec("10.00")
    assert max_discount_pct_for_margin(Dec("30000"), Dec("27000"), Dec("25")) == Dec("0.00")
    sc = {s.discount_pct: s for s in negotiation_scenarios(Dec("40000"), Dec("27000"), Dec("25"), Dec("5"))}
    assert sc[Dec("5.00")].status == "ok" and sc[Dec("5.00")].price == Dec("38000.00")
    assert sc[Dec("7.50")].status == "approval"
    assert sc[Dec("10.00")].status == "approval" and sc[Dec("10.00")].margin_pct == Dec("25.00")
    assert sc[Dec("15.00")].status == "below_min"


# ---------------------------------------------------------------- Fase 7: contratos de IA (sin proveedor)
def test_ia_nunca_confirma_mediciones_sin_validacion_humana():
    import uuid
    from dataclasses import replace
    from datetime import UTC, datetime

    from app.ai.contracts import (
        MeasurementSuggestion,
        PlanAnalysis,
        PlanDocument,
        ReviewStatus,
        accept_suggestion,
        validate_analysis,
    )
    from app.domain.enums import Unit

    doc = PlanDocument(uuid.uuid4(), uuid.uuid4(), "estructura.pdf", "0" * 64, 12)
    suggestion = MeasurementSuggestion("Forjado planta 1", "FOR-RET", Unit.M2, Dec("412.5"), Dec("0.8"))
    assert suggestion.status is ReviewStatus.PENDING_REVIEW
    assert not hasattr(suggestion, "price")
    validate_analysis(PlanAnalysis(doc, [suggestion]))
    with pytest.raises(DomainError) as err:
        validate_analysis(PlanAnalysis(doc, [replace(suggestion, status=ReviewStatus.ACCEPTED)]))
    assert err.value.code == "AI_UNREVIEWED_ONLY"
    with pytest.raises(DomainError):
        accept_suggestion(suggestion, None, datetime.now(UTC))
    reviewer = uuid.uuid4()
    accepted = accept_suggestion(suggestion, reviewer, datetime.now(UTC), Dec("410"))
    assert accepted.status is ReviewStatus.ACCEPTED and accepted.reviewed_by == reviewer
    assert accepted.quantity == Dec("410")
    with pytest.raises(DomainError):
        accept_suggestion(accepted, reviewer, datetime.now(UTC))
