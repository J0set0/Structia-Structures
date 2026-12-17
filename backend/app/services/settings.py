"""Parámetros de empresa. Son editables y nacen marcados como pendientes de validación:
STRUCTIA no da por buenos márgenes, límites ni condiciones hasta que la empresa los confirma."""
from __future__ import annotations

from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, Field

Pct = Decimal


class CompanySettings(BaseModel):
    quote_prefix: str = Field("PRE", min_length=1, max_length=8, pattern=r"^[A-Z0-9]+$")
    target_margin_pct: Decimal = Field(Decimal("25"), ge=0, lt=100)
    min_margin_pct: Decimal = Field(Decimal("15"), ge=0, lt=100)
    max_discount_pct: Decimal = Field(Decimal("5"), ge=0, le=100)
    indirect_cost_pct: Decimal = Field(Decimal("0"), ge=0, le=100)
    default_tax_mode: Literal["iva_general", "iva_reducido", "inversion_sujeto_pasivo", "exento", "custom"] = "iva_general"
    default_tax_rate: Decimal = Field(Decimal("21"), ge=0, le=100)
    validity_days: int = Field(30, ge=1, le=365)
    payment_terms: str = ""
    execution_time: str = ""
    conditions: str = ""
    exclusions: str = ""
    bank_account: str = ""
    pdf_footer: str = ""
    # Falso hasta que un responsable de la empresa revise y confirme los parámetros.
    parameters_validated: bool = False

    def to_json(self) -> dict:
        return self.model_dump(mode="json")


def load_settings(raw: dict | None) -> CompanySettings:
    return CompanySettings.model_validate(raw or {})
