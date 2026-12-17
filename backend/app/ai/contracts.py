"""Contratos del futuro asistente de lectura de planos (sin implementación de proveedor)."""
from __future__ import annotations

import uuid
from dataclasses import dataclass, field, replace
from datetime import datetime
from decimal import Decimal
from enum import StrEnum
from typing import Protocol

from app.domain.enums import Unit
from app.domain.money import DomainError


class ReviewStatus(StrEnum):
    PENDING_REVIEW = "pending_review"   # estado inicial y único que puede producir la IA
    ACCEPTED = "accepted"               # una persona la ha validado (posiblemente corrigiendo la cantidad)
    REJECTED = "rejected"


@dataclass(frozen=True)
class PlanDocument:
    """Plano aportado por el usuario (PDF). El contenido no sale de la empresa sin consentimiento expreso."""
    id: uuid.UUID
    company_id: uuid.UUID
    filename: str
    sha256: str
    pages: int


@dataclass(frozen=True)
class MeasurementSuggestion:
    """Medición propuesta para una partida. Nunca contiene precio."""
    element: str                    # p. ej. «Pilares planta baja»
    catalog_code: str | None        # código del catálogo propuesto, si se identifica
    unit: Unit
    quantity: Decimal
    confidence: Decimal             # 0–1, informativa: no sustituye a la revisión
    source_page: int | None = None
    source_note: str = ""           # de dónde sale la cifra (cuadro de pilares, cota, etc.)
    status: ReviewStatus = ReviewStatus.PENDING_REVIEW
    reviewed_by: uuid.UUID | None = None
    reviewed_at: datetime | None = None


@dataclass(frozen=True)
class OmissionWarning:
    """Posible omisión detectada (p. ej. hay forjados pero no hay partida de escaleras)."""
    code: str
    message: str


@dataclass(frozen=True)
class PlanAnalysis:
    document: PlanDocument
    suggestions: list[MeasurementSuggestion] = field(default_factory=list)
    omissions: list[OmissionWarning] = field(default_factory=list)
    model_name: str = ""            # trazabilidad del modelo utilizado


class PlanReader(Protocol):
    """Puerto que implementará cada proveedor de IA."""

    def analyze(self, document: PlanDocument, content: bytes) -> PlanAnalysis:
        """Devuelve sugerencias, todas en ``pending_review``."""
        ...


def validate_analysis(analysis: PlanAnalysis) -> PlanAnalysis:
    """Barrera de entrada: rechaza cualquier resultado de IA que se presente como ya validado."""
    for suggestion in analysis.suggestions:
        if suggestion.status is not ReviewStatus.PENDING_REVIEW or suggestion.reviewed_by is not None:
            raise DomainError("AI_UNREVIEWED_ONLY", "La IA solo puede proponer mediciones pendientes de revisión")
        if suggestion.quantity < 0:
            raise DomainError("AI_NEGATIVE_QUANTITY", "Una medición propuesta no puede ser negativa")
    return analysis


def accept_suggestion(suggestion: MeasurementSuggestion, reviewer_id: uuid.UUID, reviewed_at: datetime,
                      quantity: Decimal | None = None) -> MeasurementSuggestion:
    """Única vía para confirmar una medición: exige la identidad de la persona que la valida."""
    if reviewer_id is None:
        raise DomainError("AI_REVIEWER_REQUIRED", "Una medición propuesta por IA requiere validación humana")
    if suggestion.status is not ReviewStatus.PENDING_REVIEW:
        raise DomainError("AI_ALREADY_REVIEWED", "La sugerencia ya fue revisada")
    final = suggestion.quantity if quantity is None else quantity
    if final < 0:
        raise DomainError("AI_NEGATIVE_QUANTITY", "La medición no puede ser negativa")
    return replace(suggestion, quantity=final, status=ReviewStatus.ACCEPTED, reviewed_by=reviewer_id,
                   reviewed_at=reviewed_at)
