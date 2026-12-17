"""Catálogo central de permisos y roles de sistema."""
from __future__ import annotations

PERMISSIONS: dict[str, str] = {
    "clients.read": "Ver clientes",
    "clients.write": "Crear y editar clientes",
    "projects.read": "Ver obras",
    "projects.write": "Crear y editar obras",
    "catalog.read": "Ver catálogo de partidas",
    "catalog.write": "Editar catálogo de partidas",
    "resources.read": "Ver recursos (incluye costes unitarios)",
    "resources.write": "Editar recursos",
    "tariffs.read": "Ver tarifas de venta",
    "tariffs.write": "Editar tarifas y coeficientes",
    "quotes.read": "Ver presupuestos",
    "quotes.write": "Crear y editar presupuestos",
    "quotes.issue": "Emitir ofertas",
    "quotes.approve": "Aprobar descuentos y precios bajo mínimo",
    "costs.view": "Ver costes, márgenes y rentabilidad (confidencial)",
    "crm.read": "Ver pipeline y actividades",
    "crm.write": "Gestionar pipeline y actividades",
    "actual_costs.read": "Ver costes reales",
    "actual_costs.write": "Registrar costes reales",
    "reports.view": "Ver informes",
    "imports.run": "Importar datos desde Excel/CSV",
    "settings.manage": "Configurar empresa y parámetros",
    "users.manage": "Gestionar usuarios y roles",
    "audit.view": "Ver registro de auditoría",
}

ALL = sorted(PERMISSIONS)

ADMIN_ROLE = "Administrador"

SYSTEM_ROLES: dict[str, dict] = {
    ADMIN_ROLE: {"description": "Acceso completo", "permissions": ALL},
    "Dirección": {
        "description": "Dirección: todo salvo gestión de usuarios",
        "permissions": [p for p in ALL if p != "users.manage"],
    },
    "Presupuestista": {
        "description": "Elabora presupuestos con visibilidad de costes",
        "permissions": [
            "clients.read", "clients.write", "projects.read", "projects.write", "catalog.read", "catalog.write",
            "resources.read", "resources.write", "tariffs.read", "quotes.read", "quotes.write", "quotes.issue",
            "costs.view", "crm.read", "crm.write", "actual_costs.read", "reports.view", "imports.run",
        ],
    },
    "Comercial": {
        "description": "Seguimiento comercial sin acceso a costes ni márgenes",
        "permissions": [
            "clients.read", "clients.write", "projects.read", "projects.write", "catalog.read", "tariffs.read",
            "quotes.read", "quotes.write", "crm.read", "crm.write",
        ],
    },
    "Consulta": {
        "description": "Solo lectura, sin costes",
        "permissions": ["clients.read", "projects.read", "catalog.read", "quotes.read", "crm.read"],
    },
}
