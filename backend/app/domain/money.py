"""Aritmética monetaria centralizada.

Reglas (única fuente de verdad para todo el sistema):
- Nunca se usa ``float``. Todo valor entra como ``Decimal``, ``int`` o ``str``.
- Precios unitarios, cantidades, factores y costes unitarios: 6 decimales.
- Importes monetarios: 2 decimales, redondeo comercial ``ROUND_HALF_UP``.
- El redondeo monetario se aplica por línea; los totales son suma de líneas
  ya redondeadas, de modo que el PDF siempre «suma» lo que muestra.
"""
from __future__ import annotations

from decimal import ROUND_HALF_UP, Decimal, InvalidOperation

MONEY_QUANT = Decimal("0.01")
UNIT_QUANT = Decimal("0.000001")
PCT_QUANT = Decimal("0.01")
ZERO = Decimal("0")
ONE = Decimal("1")
HUNDRED = Decimal("100")


class DomainError(ValueError):
    """Entrada inválida para el motor económico."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def D(value: Decimal | int | str | None, *, default: Decimal | None = None) -> Decimal:
    """Convierte a Decimal de forma estricta. Rechaza float para evitar errores binarios."""
    if value is None:
        if default is not None:
            return default
        raise DomainError("VALUE_REQUIRED", "Valor numérico obligatorio")
    if isinstance(value, bool) or isinstance(value, float):
        raise DomainError("FLOAT_NOT_ALLOWED", "No se admiten float/bool en cálculos económicos")
    if isinstance(value, Decimal):
        result = value
    else:
        try:
            result = Decimal(str(value))
        except (InvalidOperation, ValueError) as exc:
            raise DomainError("INVALID_NUMBER", f"Número no válido: {value!r}") from exc
    if not result.is_finite():
        raise DomainError("INVALID_NUMBER", "Número no finito")
    return result


def money(value: Decimal | int | str) -> Decimal:
    """Redondeo monetario a 2 decimales (half-up)."""
    return D(value).quantize(MONEY_QUANT, rounding=ROUND_HALF_UP)


def unit6(value: Decimal | int | str) -> Decimal:
    """Redondeo de magnitudes unitarias a 6 decimales (half-up)."""
    return D(value).quantize(UNIT_QUANT, rounding=ROUND_HALF_UP)


def pct2(value: Decimal | int | str) -> Decimal:
    return D(value).quantize(PCT_QUANT, rounding=ROUND_HALF_UP)


def require_non_negative(value: Decimal, code: str, label: str) -> Decimal:
    if value < ZERO:
        raise DomainError(code, f"{label} no puede ser negativo")
    return value


def require_pct(value: Decimal, code: str, label: str, *, allow_hundred: bool = True) -> Decimal:
    upper_ok = value <= HUNDRED if allow_hundred else value < HUNDRED
    if value < ZERO or not upper_ok:
        limit = "100" if allow_hundred else "menor que 100"
        raise DomainError(code, f"{label} debe estar entre 0 y {limit}")
    return value
