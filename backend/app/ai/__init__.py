"""Fase 7 (preparada, no activa en el MVP): lectura asistida de planos.

Este paquete define únicamente los contratos. No hay ningún proveedor de IA conectado y ninguna
ruta de la API lo utiliza todavía. Regla de diseño obligatoria:

    La IA nunca confirma mediciones ni precios. Solo propone ``MeasurementSuggestion`` en estado
    ``pending_review``; una persona con permiso de edición debe aceptarlas una a una, y el precio
    se resuelve siempre con las tarifas vigentes de la empresa (``services.pricing``), nunca con
    un valor sugerido por el modelo.
"""
from app.ai.contracts import (
    MeasurementSuggestion,
    OmissionWarning,
    PlanAnalysis,
    PlanDocument,
    PlanReader,
    ReviewStatus,
    accept_suggestion,
    validate_analysis,
)

__all__ = [
    "MeasurementSuggestion", "OmissionWarning", "PlanAnalysis", "PlanDocument", "PlanReader", "ReviewStatus",
    "accept_suggestion", "validate_analysis",
]
