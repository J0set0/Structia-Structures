"""Motor económico de presupuestos. Puro: sin HTTP, sin base de datos, sin E/S.

Cálculo comercial
    precio unitario ajustado = precio base × f.volumen × f.plantas × f.dificultad × f.ubicación  (6 decimales)
    importe base  = cantidad × precio unitario ajustado                                         (2 decimales)
    importe final = importe base + adicionales − descuentos

Cálculo de costes
    coste de partida = Σ cantidad de recurso × coste unitario, solo recursos imputables
    coste total      = directos + subcontrataciones (no incluidas en directos) + indirectos
    Cada recurso cae en exactamente un cubo (directo, subcontrata, cliente, excluido):
    es imposible contabilizarlo dos veces.
"""
from __future__ import annotations

from collections import Counter
from collections.abc import Mapping
from dataclasses import dataclass, field
from decimal import Decimal

from .enums import ResourceType, Responsible
from .margins import (
    apply_discount,
    margin_on_sale_pct,
    markup_on_cost_pct,
    price_for_margin,
    profit,
)
from .materials import resolve_responsible
from .money import (
    HUNDRED,
    ZERO,
    D,
    DomainError,
    money,
    pct2,
    require_non_negative,
    require_pct,
    unit6,
)
from .tariffs import Factors
from .taxes import TaxResult, compute_tax


@dataclass(frozen=True)
class Notice:
    code: str
    message: str
    severity: str = "warning"  # info | warning | blocking
    item_key: str | None = None


@dataclass(frozen=True)
class ResourceInput:
    key: str
    type: str
    name: str
    unit: str
    quantity_per_unit: Decimal
    unit_cost: Decimal
    code: str = ""


@dataclass(frozen=True)
class ItemInput:
    key: str
    description: str
    unit: str
    quantity: Decimal
    base_unit_price: Decimal | None = None
    factors: Factors = field(default_factory=Factors)
    extras_amount: Decimal = ZERO
    discount_pct: Decimal = ZERO
    discount_amount: Decimal = ZERO
    included_in_base: bool = False
    catalog_code: str | None = None
    covers_codes: tuple[str, ...] = ()
    duplicate_ack: bool = False
    resources: tuple[ResourceInput, ...] = ()
    manual_unit_cost: Decimal | None = None
    estimated_unit_cost: Decimal | None = None
    is_subcontract: bool = False
    overrides: Mapping[str, str] = field(default_factory=dict)
    code: str = ""


@dataclass(frozen=True)
class QuoteInput:
    items: tuple[ItemInput, ...]
    global_assignments: Mapping[str, str] = field(default_factory=dict)
    discount_pct: Decimal = ZERO
    discount_amount: Decimal = ZERO
    indirect_cost_pct: Decimal = ZERO
    tax_mode: str = "iva_general"
    tax_rate: Decimal = Decimal("21")
    target_margin_pct: Decimal = Decimal("0")
    min_margin_pct: Decimal = Decimal("0")
    max_discount_pct: Decimal = HUNDRED  # límite de descuento sin aprobación


@dataclass
class ResourceResult:
    key: str
    code: str
    type: str
    name: str
    unit: str
    quantity_per_unit: Decimal
    total_quantity: Decimal
    unit_cost: Decimal
    amount: Decimal
    responsible: str
    responsible_source: str
    bucket: str  # direct | subcontract | client | excluded


@dataclass
class ItemResult:
    key: str
    unit_price: Decimal | None
    combined_factor: Decimal
    base_amount: Decimal
    extras_amount: Decimal
    discount: Decimal
    final_amount: Decimal
    price_status: str  # ok | missing | included
    cost_source: str  # resources | manual | estimated | children | none
    direct_cost: Decimal
    subcontract_cost: Decimal
    client_supplied_value: Decimal
    excluded_value: Decimal
    pending_value: Decimal
    resources: list[ResourceResult]

    @property
    def imputable_cost(self) -> Decimal:
        return self.direct_cost + self.subcontract_cost

    @property
    def profit(self) -> Decimal:
        return self.final_amount - self.imputable_cost

    @property
    def margin_pct(self) -> Decimal | None:
        return margin_on_sale_pct(self.final_amount, self.imputable_cost)


@dataclass
class QuoteResult:
    items: list[ItemResult]
    subtotal: Decimal
    discount_total: Decimal
    discount_effective_pct: Decimal
    tax: TaxResult
    direct_cost: Decimal
    subcontract_cost: Decimal
    indirect_cost: Decimal
    total_cost: Decimal
    client_supplied_value: Decimal
    excluded_value: Decimal
    pending_value: Decimal
    cost_by_type: dict[str, Decimal]
    profit: Decimal
    margin_pct: Decimal | None
    markup_pct: Decimal | None
    target_price: Decimal
    min_price: Decimal
    below_min_price: bool
    cost_complete: bool
    approval_reasons: list[str]
    notices: list[Notice]

    @property
    def taxable_base(self) -> Decimal:
        return self.tax.taxable_base

    @property
    def total(self) -> Decimal:
        return self.tax.total

    @property
    def requires_approval(self) -> bool:
        return bool(self.approval_reasons)

    @property
    def blocking(self) -> list[Notice]:
        return [n for n in self.notices if n.severity == "blocking"]


def adjusted_unit_price(base_unit_price: Decimal, factors: Factors) -> Decimal:
    base = require_non_negative(D(base_unit_price), "NEGATIVE_PRICE", "El precio base")
    return unit6(base * D(factors.volume) * D(factors.floors) * D(factors.difficulty) * D(factors.location))


def line_amount(quantity: Decimal, unit_price: Decimal) -> Decimal:
    qty = require_non_negative(D(quantity), "NEGATIVE_QUANTITY", "La cantidad")
    return money(qty * D(unit_price))


def _bucket_for(resource_type: str, responsible: Responsible, whole_item_subcontract: bool) -> str:
    if responsible == Responsible.CLIENT:
        return "client"
    if responsible == Responsible.NOT_INCLUDED:
        return "excluded"
    if (
        responsible == Responsible.SUBCONTRACTOR
        or resource_type == ResourceType.SUBCONTRACT
        or whole_item_subcontract
    ):
        return "subcontract"
    return "direct"  # empresa o pendiente (se imputa por prudencia)


def _calc_item(item: ItemInput, global_assignments: Mapping[str, str], notices: list[Notice]) -> ItemResult:
    qty = require_non_negative(D(item.quantity), "NEGATIVE_QUANTITY", "La cantidad")
    extras = require_non_negative(money(item.extras_amount), "NEGATIVE_EXTRAS", "El importe adicional")

    # --- Venta -----------------------------------------------------------------
    if item.included_in_base:
        unit_price: Decimal | None = ZERO
        base_amount = discount = final_amount = ZERO.quantize(Decimal("0.01"))
        extras = ZERO.quantize(Decimal("0.01"))
        price_status = "included"
    elif item.base_unit_price is None:
        unit_price = None
        base_amount = money(0)
        discount, final_amount = apply_discount(extras, item.discount_pct, item.discount_amount)
        price_status = "missing"
        notices.append(Notice("PRICE_MISSING", f"«{item.description}» no tiene precio.", "blocking", item.key))
    else:
        unit_price = adjusted_unit_price(item.base_unit_price, item.factors)
        base_amount = line_amount(qty, unit_price)
        discount, final_amount = apply_discount(base_amount + extras, item.discount_pct, item.discount_amount)
        price_status = "ok"
    if qty == ZERO and not item.included_in_base:
        notices.append(Notice("ZERO_QUANTITY", f"«{item.description}» tiene cantidad cero.", "warning", item.key))

    # --- Coste -----------------------------------------------------------------
    resources: list[ResourceResult] = []
    direct = subcontract = client_value = excluded = pending = money(0)
    seen: set[str] = set()
    for res in item.resources:
        if res.key in seen:
            raise DomainError("DUPLICATE_RESOURCE", f"Recurso duplicado en «{item.description}»: {res.name}")
        seen.add(res.key)
        per_unit = require_non_negative(D(res.quantity_per_unit), "NEGATIVE_QUANTITY", "El rendimiento del recurso")
        ucost = require_non_negative(D(res.unit_cost), "NEGATIVE_COST", "El coste unitario")
        total_qty = unit6(qty * per_unit)
        amount = money(total_qty * ucost)
        responsible, source = resolve_responsible(res.key, res.type, item.overrides, global_assignments)
        bucket = _bucket_for(res.type, responsible, item.is_subcontract)
        if bucket == "direct":
            direct += amount
        elif bucket == "subcontract":
            subcontract += amount
        elif bucket == "client":
            client_value += amount
        else:
            excluded += amount
        if responsible == Responsible.PENDING:
            pending += amount
        resources.append(ResourceResult(
            res.key, res.code, res.type, res.name, res.unit, unit6(per_unit), total_qty, unit6(ucost),
            amount, responsible.value, source, bucket,
        ))

    if item.resources:
        cost_source = "resources"
    elif item.manual_unit_cost is not None or item.estimated_unit_cost is not None:
        manual = item.manual_unit_cost is not None
        ucost = require_non_negative(
            D(item.manual_unit_cost if manual else item.estimated_unit_cost), "NEGATIVE_COST", "El coste unitario"
        )
        amount = money(qty * ucost)
        cost_source = "manual" if manual else "estimated"
        # Partida sin descomposición: la excepción «*» de partida decide quién la asume.
        responsible, _ = resolve_responsible("", "", item.overrides, {})
        bucket = _bucket_for("", responsible, item.is_subcontract)
        if bucket == "direct":
            direct += amount
        elif bucket == "subcontract":
            subcontract += amount
        elif bucket == "client":
            client_value += amount
        else:
            excluded += amount
        if responsible == Responsible.PENDING:
            pending += amount
    else:
        cost_source = "none"

    if pending > ZERO or any(r.responsible == Responsible.PENDING for r in resources):
        notices.append(Notice(
            "RESPONSIBLE_PENDING",
            f"«{item.description}» tiene recursos con responsable pendiente de decidir.", "blocking", item.key,
        ))

    return ItemResult(
        key=item.key, unit_price=unit_price, combined_factor=item.factors.combined,
        base_amount=base_amount, extras_amount=extras, discount=discount, final_amount=final_amount,
        price_status=price_status, cost_source=cost_source, direct_cost=direct, subcontract_cost=subcontract,
        client_supplied_value=client_value, excluded_value=excluded, pending_value=pending, resources=resources,
    )


def _resolve_base_coverage(items: tuple[ItemInput, ...], results: list[ItemResult], notices: list[Notice]) -> None:
    """Evita duplicidades entre la tarifa base (p. ej. estructura completa €/m²) y partidas detalladas."""
    base_lines = [(i, r) for i, r in zip(items, results, strict=True) if i.covers_codes and not i.included_in_base]
    covered_codes = {code for i, _ in base_lines for code in i.covers_codes}

    for item in items:
        code = item.catalog_code
        if item.included_in_base:
            if not code or code not in covered_codes:
                notices.append(Notice(
                    "INCLUDED_WITHOUT_BASE",
                    f"«{item.description}» está marcada como incluida, pero ninguna partida base la cubre.",
                    "blocking", item.key,
                ))
        elif code and code in covered_codes and not item.covers_codes and not item.duplicate_ack:
            notices.append(Notice(
                "ALREADY_IN_BASE",
                f"«{item.description}» ya está incluida en la tarifa base. Márquela como incluida "
                "o confirme que es un trabajo adicional.",
                "blocking", item.key,
            ))

    # Coste de la partida base: si sus partidas incluidas llevan coste propio, el coste
    # estimado de tarifa de la base se descarta (de lo contrario se contaría dos veces).
    for base_item, base_result in base_lines:
        # Solo cuenta el detalle ya medido: una partida incluida sin cantidad todavía no aporta coste
        # y no debe borrar la estimación de la tarifa (el margen pasaría a parecer del 100 %).
        children = [
            r for i, r in zip(items, results, strict=True)
            if i.included_in_base and i.catalog_code in base_item.covers_codes and r.cost_source != "none"
            and D(i.quantity) > ZERO
        ]
        if not children:
            continue
        if base_result.cost_source == "estimated":
            base_result.direct_cost = money(0)
            base_result.subcontract_cost = money(0)
            base_result.client_supplied_value = money(0)
            base_result.excluded_value = money(0)
            base_result.pending_value = money(0)
            base_result.cost_source = "children"
        elif base_result.cost_source in ("resources", "manual"):
            notices.append(Notice(
                "DOUBLE_COST_RISK",
                f"«{base_item.description}» tiene coste propio y además partidas incluidas con coste: "
                "revise que no se contabilice dos veces.",
                "warning", base_item.key,
            ))
        elif base_result.cost_source == "none":
            base_result.cost_source = "children"

    counts = Counter(i.catalog_code for i in items if i.catalog_code)
    flagged: set[str] = set()
    for item in items:
        code = item.catalog_code
        if code and counts[code] > 1 and code not in flagged and not all(
            i.duplicate_ack for i in items if i.catalog_code == code
        ):
            flagged.add(code)
            notices.append(Notice(
                "DUPLICATE_ITEM",
                f"La partida de catálogo {code} aparece {counts[code]} veces. Confirme que no está duplicada.",
                "warning", item.key,
            ))


def calculate_quote(data: QuoteInput) -> QuoteResult:
    require_pct(D(data.indirect_cost_pct), "INVALID_INDIRECT", "El porcentaje de costes indirectos")
    require_pct(D(data.max_discount_pct), "INVALID_DISCOUNT_LIMIT", "El límite de descuento")
    keys = [i.key for i in data.items]
    if len(keys) != len(set(keys)):
        raise DomainError("DUPLICATE_ITEM_KEY", "Hay partidas con el mismo identificador")

    notices: list[Notice] = []
    results = [_calc_item(item, data.global_assignments, notices) for item in data.items]
    _resolve_base_coverage(data.items, results, notices)

    subtotal = sum((r.final_amount for r in results), money(0))
    try:
        discount_total, net = apply_discount(subtotal, data.discount_pct, data.discount_amount)
    except DomainError as exc:
        if exc.code != "DISCOUNT_EXCEEDS_AMOUNT":
            raise
        discount_total, net = subtotal, money(0)
        notices.append(Notice("DISCOUNT_EXCEEDS_AMOUNT", "El descuento global supera el importe del presupuesto.", "blocking"))
    tax = compute_tax(net, data.tax_mode, data.tax_rate)

    direct = sum((r.direct_cost for r in results), money(0))
    subcontract = sum((r.subcontract_cost for r in results), money(0))
    indirect = money((direct + subcontract) * D(data.indirect_cost_pct) / HUNDRED)
    total_cost = direct + subcontract + indirect

    cost_by_type: dict[str, Decimal] = {}
    for r in results:
        if r.resources:
            for res in r.resources:
                if res.bucket in ("direct", "subcontract"):
                    key = "subcontract" if res.bucket == "subcontract" else res.type
                    cost_by_type[key] = cost_by_type.get(key, money(0)) + res.amount
        elif r.imputable_cost:
            key = "subcontract" if r.subcontract_cost else "unclassified"
            cost_by_type[key] = cost_by_type.get(key, money(0)) + r.imputable_cost

    cost_complete = True
    for item, r in zip(data.items, results, strict=True):
        priced = r.price_status == "ok" and r.final_amount > ZERO
        # Línea con importe y sin ningún coste propio (ni imputable ni asumido por terceros). El coste de
        # una partida base puede estar en sus partidas incluidas («children»): ese caso no se avisa aquí.
        costless = r.cost_source == "none" or (
            r.cost_source != "children" and r.imputable_cost + r.client_supplied_value + r.excluded_value == ZERO
        )
        if priced and costless:
            cost_complete = False
            notices.append(Notice(
                "COST_MISSING", f"«{item.description}» no tiene coste: el margen no es fiable.", "warning", item.key,
            ))
        elif r.cost_source == "estimated":
            notices.append(Notice(
                "COST_ESTIMATED", f"«{item.description}» usa el coste estimado de tarifa.", "info", item.key,
            ))

    target_price = price_for_margin(total_cost, data.target_margin_pct)
    min_price = price_for_margin(total_cost, data.min_margin_pct)
    below_min = total_cost > ZERO and net < min_price
    effective_pct = pct2(discount_total / subtotal * HUNDRED) if subtotal > ZERO else pct2(0)

    approval_reasons: list[str] = []
    if effective_pct > D(data.max_discount_pct):
        approval_reasons.append(
            f"El descuento ({effective_pct} %) supera el límite autorizado ({pct2(data.max_discount_pct)} %)."
        )
    if below_min:
        approval_reasons.append(
            f"El precio ({net} €) queda por debajo del mínimo autorizado ({min_price} €)."
        )
    if net < total_cost:
        notices.append(Notice("SELLING_AT_LOSS", "El precio de venta es inferior al coste total.", "warning"))

    return QuoteResult(
        items=results, subtotal=subtotal, discount_total=discount_total, discount_effective_pct=effective_pct,
        tax=tax, direct_cost=direct, subcontract_cost=subcontract, indirect_cost=indirect, total_cost=total_cost,
        client_supplied_value=sum((r.client_supplied_value for r in results), money(0)),
        excluded_value=sum((r.excluded_value for r in results), money(0)),
        pending_value=sum((r.pending_value for r in results), money(0)),
        cost_by_type=cost_by_type, profit=profit(net, total_cost),
        margin_pct=margin_on_sale_pct(net, total_cost), markup_pct=markup_on_cost_pct(net, total_cost),
        target_price=target_price, min_price=min_price, below_min_price=below_min, cost_complete=cost_complete,
        approval_reasons=approval_reasons, notices=notices,
    )


# --------------------------------------------------------------------------- negociación
@dataclass(frozen=True)
class Scenario:
    discount_pct: Decimal
    price: Decimal
    profit: Decimal
    margin_pct: Decimal | None
    markup_pct: Decimal | None
    status: str  # ok | approval | below_min | loss


def max_discount_pct_for_margin(subtotal: Decimal, total_cost: Decimal, margin_pct: Decimal) -> Decimal:
    """Descuento máximo (en %) que mantiene el margen indicado. 0 si ya no se alcanza."""
    sub = D(subtotal)
    if sub <= ZERO:
        return pct2(0)
    floor_price = price_for_margin(total_cost, margin_pct)
    if floor_price >= sub:
        return pct2(0)
    # Se trunca hacia abajo para no rebasar nunca el precio mínimo.
    raw = (sub - floor_price) / sub * HUNDRED
    return raw.quantize(Decimal("0.01"), rounding="ROUND_DOWN")


def negotiation_scenarios(
    subtotal: Decimal, total_cost: Decimal, min_margin_pct: Decimal, max_discount_pct: Decimal,
    steps: tuple[str, ...] = ("0", "2", "3", "5", "7.5", "10", "15"),
) -> list[Scenario]:
    sub = money(subtotal)
    cost = money(total_cost)
    min_price = price_for_margin(cost, min_margin_pct)
    limit = max_discount_pct_for_margin(sub, cost, min_margin_pct)
    points = sorted({D(s) for s in steps} | ({limit} if limit > ZERO else set()))
    out: list[Scenario] = []
    for p in points:
        _, price = apply_discount(sub, p)
        if price < cost:
            status = "loss"
        elif price < min_price:
            status = "below_min"
        elif p > D(max_discount_pct):
            status = "approval"
        else:
            status = "ok"
        out.append(Scenario(pct2(p), price, profit(price, cost), margin_on_sale_pct(price, cost),
                            markup_on_cost_pct(price, cost), status))
    return out
