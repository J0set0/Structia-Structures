from .base import Base
from .crm import ActualCost, QuoteStatusHistory, SalesActivity
from .masters import (
    CatalogItem,
    CatalogItemResource,
    Client,
    ClientContact,
    PriceTariff,
    Project,
    Resource,
    TariffRule,
)
from .org import AuditLog, Company, ImportJob, PasswordResetToken, Role, User
from .quotes import (
    ItemResource,
    MaterialAssignment,
    QuoteCalculation,
    QuoteChapter,
    QuoteDocument,
    QuoteHeader,
    QuoteItem,
    QuoteSequence,
    QuoteTemplate,
    QuoteVersion,
)

TENANT_TABLES = [
    "roles", "users", "password_reset_tokens", "audit_logs", "import_jobs", "clients", "client_contacts",
    "projects", "resources", "catalog_items", "catalog_item_resources", "price_tariffs", "tariff_rules",
    "quote_headers", "quote_versions", "quote_chapters", "quote_items", "item_resources", "material_assignments",
    "quote_calculations", "quote_documents", "quote_templates", "sales_activities", "quote_status_history",
    "actual_costs", "quote_sequences",
]

__all__ = [
    "Base", "TENANT_TABLES", "ActualCost", "AuditLog", "CatalogItem", "CatalogItemResource", "Client",
    "ClientContact", "Company", "ImportJob", "ItemResource", "MaterialAssignment", "PasswordResetToken",
    "PriceTariff", "Project", "QuoteCalculation", "QuoteChapter", "QuoteDocument", "QuoteHeader", "QuoteItem",
    "QuoteSequence", "QuoteStatusHistory", "QuoteTemplate", "QuoteVersion", "Resource", "Role", "SalesActivity",
    "TariffRule", "User",
]
