"""Márgenes y recargos. Se distingue siempre margen (sobre venta) de recargo (sobre coste)."""
from __future__ import annotations

from decimal import Decimal

from .money import HUNDRED, ZERO, D, DomainError, money, pct2, require_non_negative


def _validate_margin(margin_pct: Decimal) -> Decimal:
    m = D(margin_pct)
    if m < ZERO or m >= HUNDRED:
        raise DomainError("INVALID_MARGIN", "El margen debe ser mayor o igual que 0 y menor que 100 %")
    return m


def price_for_margin(total_cost: Decimal, margin_pct: Decimal) -> Decimal:
    """Precio de venta = coste total / (1 - margen)."""
    cost = require_non_negative(D(total_cost), "NEGATIVE_COST", "El coste")
    m = _validate_margin(margin_pct)
    return money(cost / (Decimal(1) - m / HUNDRED))


def profit(sale_price: Decimal, total_cost: Decimal) -> Decimal:
    return money(D(sale_price) - D(total_cost))


def margin_on_sale_pct(sale_price: Decimal, total_cost: Decimal) -> Decimal | None:
    """Beneficio / precio de venta × 100. ``None`` si no hay venta."""
    sale = D(sale_price)
    if sale == ZERO:
        return None
    return pct2((sale - D(total_cost)) / sale * HUNDRED)


def markup_on_cost_pct(sale_price: Decimal, total_cost: Decimal) -> Decimal | None:
    """Beneficio / coste total × 100. ``None`` si no hay coste."""
    cost = D(total_cost)
    if cost == ZERO:
        return None
    return pct2((D(sale_price) - cost) / cost * HUNDRED)


def apply_discount(amount: Decimal, discount_pct: Decimal = ZERO, discount_amount: Decimal = ZERO) -> tuple[Decimal, Decimal]:
    """Devuelve (descuento total, importe neto). Rechaza descuentos inválidos o excesivos."""
    base = D(amount)
    p = D(discount_pct)
    fixed = D(discount_amount)
    if p < ZERO or p > HUNDRED:
        raise DomainError("INVALID_DISCOUNT", "El descuento porcentual debe estar entre 0 y 100")
    if fixed < ZERO:
        raise DomainError("INVALID_DISCOUNT", "El descuento no puede ser negativo")
    discount = money(base * p / HUNDRED) + money(fixed)
    if discount > money(base):
        raise DomainError("DISCOUNT_EXCEEDS_AMOUNT", "El descuento supera el importe al que se aplica")
    return discount, money(base) - discount
