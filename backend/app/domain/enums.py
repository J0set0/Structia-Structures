"""Enumeraciones del dominio. Fuente única para API, persistencia y frontend."""
from __future__ import annotations

from enum import StrEnum


class Unit(StrEnum):
    M2 = "m2"
    M3 = "m3"
    KG = "kg"
    ML = "ml"
    UD = "ud"
    H = "h"


UNIT_LABELS: dict[str, str] = {"m2": "m²", "m3": "m³", "kg": "kg", "ml": "ml", "ud": "ud", "h": "h"}


class ResourceType(StrEnum):
    MATERIAL = "material"
    LABOR = "labor"
    MACHINERY = "machinery"
    CONSUMABLE = "consumable"
    TRANSPORT = "transport"
    SUBCONTRACT = "subcontract"


RESOURCE_TYPE_LABELS: dict[str, str] = {
    "material": "Materiales",
    "labor": "Mano de obra",
    "machinery": "Maquinaria",
    "consumable": "Consumibles",
    "transport": "Transportes",
    "subcontract": "Subcontratas",
}


class Responsible(StrEnum):
    LIVANZA = "livanza"  # la empresa ofertante aporta y asume el coste
    CLIENT = "client"  # lo aporta el cliente: no se imputa, queda como obligación contractual
    SUBCONTRACTOR = "subcontractor"  # lo aporta un subcontratista pagado por la empresa
    PENDING = "pending"  # sin decidir: se imputa por prudencia y bloquea la emisión
    NOT_INCLUDED = "not_included"  # excluido de la oferta


RESPONSIBLE_LABELS: dict[str, str] = {
    "livanza": "Empresa",
    "client": "Cliente",
    "subcontractor": "Subcontratista",
    "pending": "Pendiente",
    "not_included": "No incluido",
}


class Difficulty(StrEnum):
    LOW = "baja"
    MEDIUM = "media"
    HIGH = "alta"
    VERY_HIGH = "muy_alta"


class FactorType(StrEnum):
    VOLUME = "volume"  # por superficie total de la obra (m²)
    FLOORS = "floors"  # por número de plantas
    DIFFICULTY = "difficulty"
    LOCATION = "location"  # por provincia


class TariffScope(StrEnum):
    PROJECT = "project"
    CLIENT = "client"
    PROVINCE = "province"
    GENERAL = "general"


SCOPE_PRIORITY: dict[str, int] = {"project": 0, "client": 1, "province": 2, "general": 3}


class TaxMode(StrEnum):
    IVA_GENERAL = "iva_general"
    IVA_REDUCIDO = "iva_reducido"
    ISP = "inversion_sujeto_pasivo"
    EXENTO = "exento"
    CUSTOM = "custom"


class QuoteStatus(StrEnum):
    DRAFT = "draft"
    PREPARING = "preparing"
    SENT = "sent"
    PENDING = "pending"
    NEGOTIATION = "negotiation"
    ACCEPTED = "accepted"
    REJECTED = "rejected"
    EXPIRED = "expired"


QUOTE_STATUS_LABELS: dict[str, str] = {
    "draft": "Borrador",
    "preparing": "En preparación",
    "sent": "Enviada",
    "pending": "Pendiente de respuesta",
    "negotiation": "Negociación",
    "accepted": "Aceptada",
    "rejected": "Rechazada",
    "expired": "Caducada",
}

# Transiciones comerciales permitidas (CRM).
QUOTE_TRANSITIONS: dict[str, set[str]] = {
    "draft": {"preparing", "sent", "rejected"},
    "preparing": {"draft", "sent", "rejected"},
    "sent": {"pending", "negotiation", "accepted", "rejected", "expired"},
    "pending": {"negotiation", "accepted", "rejected", "expired", "sent"},
    "negotiation": {"sent", "pending", "accepted", "rejected", "expired"},
    "accepted": set(),
    "rejected": {"negotiation", "preparing"},
    "expired": {"preparing", "negotiation"},
}
OPEN_STATUSES = {"draft", "preparing", "sent", "pending", "negotiation"}
OFFERED_STATUSES = {"sent", "pending", "negotiation", "accepted", "rejected", "expired"}


class VersionStatus(StrEnum):
    DRAFT = "draft"
    ISSUED = "issued"
    SUPERSEDED = "superseded"
    ACCEPTED = "accepted"


class QuoteMode(StrEnum):
    QUICK = "quick_m2"
    CUSTOM = "custom"
    DETAILED = "detailed"
    COMBINED = "combined"


class OfferFormat(StrEnum):
    GLOBAL = "global"
    DETAILED = "detailed"


class ApprovalStatus(StrEnum):
    NOT_REQUIRED = "not_required"
    REQUIRED = "required"
    APPROVED = "approved"
