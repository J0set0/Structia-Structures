"""Resolución de tarifas y factores de ajuste. Funciones puras.

Jerarquía: obra > cliente > provincia/condiciones > general.
Nunca se inventa un precio: si no hay tarifa, el resultado es ``missing``.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal

from .enums import SCOPE_PRIORITY, FactorType
from .money import ONE, D, DomainError, unit6


@dataclass(frozen=True)
class TariffCandidate:
    id: str
    scope: str
    base_price: Decimal
    valid_from: date
    valid_to: date | None = None
    estimated_cost: Decimal | None = None
    province: str | None = None
    client_id: str | None = None
    project_id: str | None = None
    pending_validation: bool = False
    name: str = ""


@dataclass(frozen=True)
class TariffContext:
    on_date: date
    project_id: str | None = None
    client_id: str | None = None
    province: str | None = None


@dataclass
class TariffResolution:
    status: str  # ok | expired | missing
    tariff: TariffCandidate | None = None
    warnings: list[str] = field(default_factory=list)


def _norm(text: str | None) -> str:
    return (text or "").strip().casefold()


def _applies(t: TariffCandidate, ctx: TariffContext) -> bool:
    if t.scope == "project":
        return bool(ctx.project_id) and t.project_id == ctx.project_id
    if t.scope == "client":
        return bool(ctx.client_id) and t.client_id == ctx.client_id
    if t.scope == "province":
        return bool(ctx.province) and _norm(t.province) == _norm(ctx.province)
    return t.scope == "general"


def _is_valid_on(t: TariffCandidate, on: date) -> bool:
    return t.valid_from <= on and (t.valid_to is None or on <= t.valid_to)


def resolve_tariff(candidates: list[TariffCandidate], ctx: TariffContext) -> TariffResolution:
    """Elige la tarifa aplicable según jerarquía y vigencia."""
    applicable = [t for t in candidates if _applies(t, ctx)]
    if not applicable:
        return TariffResolution("missing", None, ["No existe tarifa para esta partida: introduzca un precio manual."])

    valid = [t for t in applicable if _is_valid_on(t, ctx.on_date)]
    warnings: list[str] = []
    if valid:
        # Mayor prioridad de ámbito; a igualdad, la vigencia más reciente.
        best_priority = min(SCOPE_PRIORITY[t.scope] for t in valid)
        best = max((t for t in valid if SCOPE_PRIORITY[t.scope] == best_priority), key=lambda t: t.valid_from)
        expired_more_specific = [
            t for t in applicable
            if SCOPE_PRIORITY[t.scope] < best_priority and t.valid_to is not None and t.valid_to < ctx.on_date
        ]
        if expired_more_specific:
            warnings.append(
                "Existe una tarifa más específica caducada; se aplica la tarifa vigente de ámbito "
                f"«{best.scope}». Revise si debe renovarse."
            )
        if best.pending_validation:
            warnings.append("La tarifa aplicada está pendiente de validación.")
        return TariffResolution("ok", best, warnings)

    past = [t for t in applicable if t.valid_to is not None and t.valid_to < ctx.on_date]
    if past:
        best_priority = min(SCOPE_PRIORITY[t.scope] for t in past)
        best = max((t for t in past if SCOPE_PRIORITY[t.scope] == best_priority), key=lambda t: t.valid_to or t.valid_from)
        return TariffResolution(
            "expired", best,
            [f"Tarifa caducada el {best.valid_to:%d/%m/%Y}: confirme el precio antes de emitir."],
        )
    return TariffResolution("missing", None, ["La tarifa existente aún no ha entrado en vigor."])


@dataclass(frozen=True)
class FactorRule:
    factor_type: str
    factor: Decimal
    min_value: Decimal | None = None  # inclusive
    max_value: Decimal | None = None  # exclusivo
    match_value: str | None = None
    tariff_id: str | None = None  # None = regla global de empresa
    label: str = ""


@dataclass(frozen=True)
class FactorContext:
    surface_m2: Decimal | None = None
    floors: int | None = None
    difficulty: str | None = None
    province: str | None = None


@dataclass(frozen=True)
class Factors:
    volume: Decimal = ONE
    floors: Decimal = ONE
    difficulty: Decimal = ONE
    location: Decimal = ONE

    def __post_init__(self) -> None:
        for name in ("volume", "floors", "difficulty", "location"):
            value = D(getattr(self, name))
            if value <= 0:
                raise DomainError("INVALID_FACTOR", f"El factor «{name}» debe ser mayor que cero")

    @property
    def combined(self) -> Decimal:
        return unit6(self.volume * self.floors * self.difficulty * self.location)


def _rule_matches(rule: FactorRule, ctx: FactorContext) -> bool:
    if rule.factor_type in (FactorType.VOLUME, FactorType.FLOORS):
        raw = ctx.surface_m2 if rule.factor_type == FactorType.VOLUME else ctx.floors
        if raw is None:
            return False
        value = D(raw)
        if rule.min_value is not None and value < rule.min_value:
            return False
        if rule.max_value is not None and value >= rule.max_value:
            return False
        return True
    target = ctx.difficulty if rule.factor_type == FactorType.DIFFICULTY else ctx.province
    return bool(target) and _norm(rule.match_value) == _norm(target)


def resolve_factors(rules: list[FactorRule], ctx: FactorContext, tariff_id: str | None = None) -> Factors:
    """Calcula los cuatro factores. Sin regla aplicable el factor es 1 (no se inventan ajustes).

    Las reglas propias de una tarifa sustituyen a las globales del mismo tipo.
    """
    values: dict[str, Decimal] = {}
    for ftype in FactorType:
        own = [r for r in rules if r.factor_type == ftype and tariff_id and r.tariff_id == tariff_id]
        pool = own or [r for r in rules if r.factor_type == ftype and r.tariff_id is None]
        match = next((r for r in pool if _rule_matches(r, ctx)), None)
        values[ftype.value] = D(match.factor) if match else ONE
    return Factors(values["volume"], values["floors"], values["difficulty"], values["location"])
