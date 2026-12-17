"""Puente entre persistencia y dominio para tarifas: carga candidatos y reglas y delega en el dominio."""
from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import date
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.domain.tariffs import (
    FactorContext,
    FactorRule,
    Factors,
    TariffCandidate,
    TariffContext,
    TariffResolution,
    resolve_factors,
    resolve_tariff,
)
from app.models import PriceTariff, TariffRule


@dataclass
class PricingContext:
    on_date: date
    client_id: uuid.UUID | None = None
    project_id: uuid.UUID | None = None
    province: str | None = None
    surface_m2: Decimal | None = None
    floors: int | None = None
    difficulty: str | None = None


def _candidate(t: PriceTariff) -> TariffCandidate:
    return TariffCandidate(
        id=str(t.id), scope=t.scope, base_price=t.base_price, valid_from=t.valid_from, valid_to=t.valid_to,
        estimated_cost=t.estimated_cost, province=t.province,
        client_id=str(t.client_id) if t.client_id else None,
        project_id=str(t.project_id) if t.project_id else None,
        pending_validation=t.pending_validation, name=t.name,
    )


def load_rules(db: Session) -> list[FactorRule]:
    rows = db.execute(
        select(TariffRule).where(TariffRule.is_active).order_by(TariffRule.factor_type, TariffRule.min_value.nulls_first())
    ).scalars().all()
    return [FactorRule(
        factor_type=r.factor_type, factor=r.factor, min_value=r.min_value, max_value=r.max_value,
        match_value=r.match_value, tariff_id=str(r.tariff_id) if r.tariff_id else None, label=r.label,
    ) for r in rows]


def resolve_pricing(
    db: Session, catalog_item_id: uuid.UUID, ctx: PricingContext, rules: list[FactorRule] | None = None,
) -> tuple[TariffResolution, Factors]:
    tariffs = db.execute(select(PriceTariff).where(PriceTariff.catalog_item_id == catalog_item_id)).scalars().all()
    resolution = resolve_tariff(
        [_candidate(t) for t in tariffs],
        TariffContext(
            on_date=ctx.on_date, project_id=str(ctx.project_id) if ctx.project_id else None,
            client_id=str(ctx.client_id) if ctx.client_id else None, province=ctx.province,
        ),
    )
    if resolution.tariff is None:
        return resolution, Factors()
    factors = resolve_factors(
        rules if rules is not None else load_rules(db),
        FactorContext(surface_m2=ctx.surface_m2, floors=ctx.floors, difficulty=ctx.difficulty, province=ctx.province),
        resolution.tariff.id,
    )
    return resolution, factors
