"""Tratamiento fiscal por operación. No se asume un único régimen para todas las obras."""
from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal

from .enums import TaxMode
from .money import HUNDRED, ZERO, D, DomainError, money

# Tipos de referencia. Son valores por defecto editables en configuración de empresa;
# el tratamiento aplicado a cada oferta debe validarlo una persona antes de emitir.
DEFAULT_RATES: dict[str, Decimal] = {
    TaxMode.IVA_GENERAL: Decimal("21"),
    TaxMode.IVA_REDUCIDO: Decimal("10"),
    TaxMode.ISP: Decimal("0"),
    TaxMode.EXENTO: Decimal("0"),
}

TAX_MODE_LABELS: dict[str, str] = {
    "iva_general": "IVA general",
    "iva_reducido": "IVA reducido",
    "inversion_sujeto_pasivo": "Inversión del sujeto pasivo",
    "exento": "Exento",
    "custom": "Tipo personalizado",
}

TAX_LEGAL_NOTES: dict[str, str] = {
    "inversion_sujeto_pasivo": (
        "Operación con inversión del sujeto pasivo conforme al art. 84.Uno.2.º f) de la Ley 37/1992 del IVA."
    ),
    "exento": "Operación exenta de IVA.",
}


@dataclass(frozen=True)
class TaxResult:
    mode: str
    rate: Decimal
    taxable_base: Decimal
    tax_amount: Decimal
    total: Decimal


def compute_tax(taxable_base: Decimal, mode: str, rate: Decimal) -> TaxResult:
    try:
        tax_mode = TaxMode(mode)
    except ValueError as exc:
        raise DomainError("INVALID_TAX_MODE", f"Régimen fiscal no válido: {mode}") from exc
    r = D(rate)
    if r < ZERO or r > HUNDRED:
        raise DomainError("INVALID_TAX_RATE", "El tipo impositivo debe estar entre 0 y 100")
    if tax_mode in (TaxMode.ISP, TaxMode.EXENTO) and r != ZERO:
        raise DomainError("INVALID_TAX_RATE", "Este régimen fiscal exige tipo 0 %")
    base = money(taxable_base)
    tax = money(base * r / HUNDRED)
    return TaxResult(tax_mode.value, r, base, tax, base + tax)
