"""Responsabilidad de aportación de recursos (materiales mixtos).

Prioridad de resolución (la excepción de partida siempre prevalece):
1. Excepción de partida para el recurso concreto      -> ``resource:<clave>``
2. Excepción de partida para un tipo de recurso        -> ``type:<tipo>``
3. Excepción de partida para todos sus recursos        -> ``*``
4. Configuración global de la obra por tipo de recurso -> ``type:<tipo>``
5. Configuración global por defecto                    -> ``*``
6. Empresa ofertante (valor por omisión)
"""
from __future__ import annotations

from collections.abc import Mapping

from .enums import Responsible


def resolve_responsible(
    resource_key: str,
    resource_type: str,
    item_overrides: Mapping[str, str] | None,
    global_config: Mapping[str, str] | None,
) -> tuple[Responsible, str]:
    """Devuelve (responsable, origen) con origen ``item`` | ``global`` | ``default``."""
    item_overrides = item_overrides or {}
    global_config = global_config or {}
    for key in (f"resource:{resource_key}", f"type:{resource_type}", "*"):
        if key in item_overrides:
            return Responsible(item_overrides[key]), "item"
    for key in (f"type:{resource_type}", "*"):
        if key in global_config:
            return Responsible(global_config[key]), "global"
    return Responsible.LIVANZA, "default"
