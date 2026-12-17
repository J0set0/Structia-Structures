"""Edición de versiones en borrador: partidas, capítulos, recursos y responsables de materiales.

Toda mutación pasa por ``locked_version``: bloquea la fila, exige que la versión sea un borrador
y que el ``lock_version`` del cliente coincida (concurrencia optimista), y lo incrementa.
"""
from __future__ import annotations

import uuid
from datetime import date
from decimal import Decimal

from sqlalchemy import delete, func, select

from app.core.deps import Ctx
from app.core.errors import Conflict, Forbidden, NotFound, Unprocessable
from app.models import (
    CatalogItem,
    CatalogItemResource,
    ItemResource,
    MaterialAssignment,
    QuoteChapter,
    QuoteHeader,
    QuoteItem,
    QuoteVersion,
    Resource,
)
from app.services.pricing import PricingContext, load_rules, resolve_pricing

RESPONSIBLES = {"livanza", "client", "subcontractor", "pending", "not_included"}
RESOURCE_TYPES = {"material", "labor", "machinery", "consumable", "transport", "subcontract"}
CONTEXT_FIELDS = {"price_date", "surface_m2", "floors", "difficulty", "province"}
COST_VERSION_FIELDS = {"target_margin_pct", "min_margin_pct", "max_discount_pct", "indirect_cost_pct", "notes_internal"}


def locked_version(ctx: Ctx, version_id: uuid.UUID, expected_lock: int | None) -> QuoteVersion:
    version = ctx.db.execute(
        select(QuoteVersion).where(QuoteVersion.id == version_id).with_for_update()
    ).scalar_one_or_none()
    if version is None or version.company_id != ctx.company_id:
        raise NotFound("Versión de presupuesto no encontrada")
    if version.status != "draft":
        raise Conflict("La versión está emitida y es inmutable. Cree una nueva versión para modificarla.",
                       code="VERSION_LOCKED")
    if expected_lock is None:
        raise Unprocessable("Falta la cabecera If-Match con la versión de bloqueo", code="LOCK_REQUIRED")
    if version.lock_version != expected_lock:
        raise Conflict(
            "Otro usuario ha modificado el presupuesto. Recargue para ver los cambios.",
            code="VERSION_CONFLICT", details={"current_lock_version": version.lock_version},
        )
    version.lock_version += 1
    return version


def pricing_context(ctx: Ctx, version: QuoteVersion) -> PricingContext:
    quote = ctx.db.get(QuoteHeader, version.quote_id)
    return PricingContext(
        on_date=version.price_date, client_id=quote.client_id, project_id=quote.project_id,
        province=version.province, surface_m2=version.surface_m2, floors=version.floors,
        difficulty=version.difficulty,
    )


def apply_tariff(ctx: Ctx, item: QuoteItem, pctx: PricingContext, rules=None) -> None:
    """Resuelve precio y coeficientes de una partida de catálogo. Sin tarifa, el precio queda vacío."""
    resolution, factors = resolve_pricing(ctx.db, item.catalog_item_id, pctx, rules)
    item.price_source = "tariff"
    item.tariff_status = resolution.status
    item.tariff_warning = " ".join(resolution.warnings)[:400] or None
    if resolution.tariff is None:
        item.tariff_id, item.base_unit_price, item.estimated_unit_cost = None, None, None
    else:
        item.tariff_id = uuid.UUID(resolution.tariff.id)
        item.base_unit_price = resolution.tariff.base_price
        item.estimated_unit_cost = resolution.tariff.estimated_cost
    if not item.factors_manual:
        item.factor_volume, item.factor_floors = factors.volume, factors.floors
        item.factor_difficulty, item.factor_location = factors.difficulty, factors.location


def reprice_version(ctx: Ctx, version: QuoteVersion) -> int:
    """Vuelve a resolver tarifas y coeficientes de las partidas con precio de tarifa."""
    pctx = pricing_context(ctx, version)
    rules = load_rules(ctx.db)
    items = ctx.db.execute(select(QuoteItem).where(
        QuoteItem.version_id == version.id, QuoteItem.price_source == "tariff", QuoteItem.catalog_item_id.is_not(None)
    )).scalars().all()
    for item in items:
        apply_tariff(ctx, item, pctx, rules)
    ctx.db.flush()
    return len(items)


def get_chapter(ctx: Ctx, version: QuoteVersion, chapter_id: uuid.UUID) -> QuoteChapter:
    chapter = ctx.db.get(QuoteChapter, chapter_id)
    if chapter is None or chapter.version_id != version.id:
        raise NotFound("Capítulo no encontrado")
    return chapter


def get_item(ctx: Ctx, version: QuoteVersion, item_id: uuid.UUID) -> QuoteItem:
    item = ctx.db.get(QuoteItem, item_id)
    if item is None or item.version_id != version.id:
        raise NotFound("Partida no encontrada")
    return item


def _next_position(ctx: Ctx, model, **filters) -> int:
    stmt = select(func.coalesce(func.max(model.position), -1) + 1)
    for key, value in filters.items():
        stmt = stmt.where(getattr(model, key) == value)
    return ctx.db.execute(stmt).scalar_one()


def add_chapter(ctx: Ctx, version: QuoteVersion, name: str, code: str | None = None) -> QuoteChapter:
    position = _next_position(ctx, QuoteChapter, version_id=version.id)
    chapter = QuoteChapter(company_id=ctx.company_id, version_id=version.id, position=position,
                           code=code or f"{position + 1:02d}", name=name)
    ctx.db.add(chapter)
    ctx.db.flush()
    return chapter


def ensure_chapter(ctx: Ctx, version: QuoteVersion, chapter_id: uuid.UUID | None, name: str = "Estructura") -> QuoteChapter:
    if chapter_id:
        return get_chapter(ctx, version, chapter_id)
    first = ctx.db.execute(select(QuoteChapter).where(QuoteChapter.version_id == version.id)
                           .order_by(QuoteChapter.position).limit(1)).scalar_one_or_none()
    return first or add_chapter(ctx, version, name)


def copy_catalog_resources(ctx: Ctx, item: QuoteItem) -> None:
    rows = ctx.db.execute(
        select(CatalogItemResource, Resource).join(Resource, Resource.id == CatalogItemResource.resource_id)
        .where(CatalogItemResource.catalog_item_id == item.catalog_item_id).order_by(Resource.type, Resource.name)
    ).all()
    for position, (line, res) in enumerate(rows):
        ctx.db.add(ItemResource(
            company_id=ctx.company_id, version_id=item.version_id, item_id=item.id, resource_id=res.id,
            position=position, code=res.code, name=res.name, type=res.type, unit=res.unit,
            quantity_per_unit=line.quantity_per_unit, unit_cost=res.unit_cost,
        ))


def add_item(ctx: Ctx, version: QuoteVersion, data: dict, pctx: PricingContext | None = None, rules=None) -> QuoteItem:
    """Añade una partida de catálogo (precio por tarifa) o personalizada (precio manual)."""
    chapter = ensure_chapter(ctx, version, data.get("chapter_id"))
    position = _next_position(ctx, QuoteItem, chapter_id=chapter.id)
    quantity = data.get("quantity") if data.get("quantity") is not None else Decimal("0")
    common = dict(company_id=ctx.company_id, version_id=version.id, chapter_id=chapter.id, position=position,
                  quantity=quantity, measurement_note=data.get("measurement_note"), notes=data.get("notes"))
    if data.get("catalog_item_id"):
        cat = ctx.db.get(CatalogItem, data["catalog_item_id"])
        if cat is None or cat.company_id != ctx.company_id:
            raise NotFound("Partida de catálogo no encontrada")
        item = QuoteItem(**common, catalog_item_id=cat.id, code=cat.code,
                         description=data.get("description") or cat.name, unit=cat.unit,
                         covers_codes=list(cat.covers_codes or []), is_subcontract=cat.is_subcontract,
                         included_in_base=bool(data.get("included_in_base")))
        ctx.db.add(item)
        ctx.db.flush()
        apply_tariff(ctx, item, pctx or pricing_context(ctx, version), rules)
        if data.get("base_unit_price") is not None:
            set_manual_price(item, data["base_unit_price"])
        copy_catalog_resources(ctx, item)
    else:
        if not data.get("description") or not data.get("unit"):
            raise Unprocessable("Una partida personalizada necesita descripción y unidad")
        item = QuoteItem(**common, code=data.get("code") or "", description=data["description"], unit=data["unit"],
                         price_source="manual", tariff_status="manual", base_unit_price=data.get("base_unit_price"),
                         is_subcontract=bool(data.get("is_subcontract")))
        if data.get("manual_unit_cost") is not None:
            if not ctx.can("costs.view"):
                raise Forbidden("No tiene permiso para informar costes")
            item.manual_unit_cost = data["manual_unit_cost"]
        ctx.db.add(item)
    ctx.db.flush()
    return item


def set_manual_price(item: QuoteItem, price: Decimal | None) -> None:
    item.base_unit_price = price
    item.price_source, item.tariff_status, item.tariff_warning = "manual", "manual", None


def patch_item(ctx: Ctx, version: QuoteVersion, item: QuoteItem, data: dict) -> None:
    data = dict(data)
    if "manual_unit_cost" in data or "is_subcontract" in data:
        if not ctx.can("costs.view"):
            raise Forbidden("No tiene permiso para modificar costes")
    if data.pop("restore_tariff", False):
        if not item.catalog_item_id:
            raise Unprocessable("Solo las partidas de catálogo pueden recuperar el precio de tarifa")
        if data.pop("reset_factors", False):
            item.factors_manual = False
        apply_tariff(ctx, item, pricing_context(ctx, version))
        data.pop("base_unit_price", None)
    if data.pop("confirm_price", False):
        if item.base_unit_price is None:
            raise Unprocessable("No hay precio que confirmar")
        set_manual_price(item, item.base_unit_price)
    if "base_unit_price" in data:
        price = data.pop("base_unit_price")
        if price != item.base_unit_price or item.base_unit_price is None:
            set_manual_price(item, price)
    factor_keys = {"factor_volume", "factor_floors", "factor_difficulty", "factor_location"}
    if factor_keys & data.keys():
        item.factors_manual = True
    if data.get("factors_manual") is False and item.factors_manual:
        item.factors_manual = False
        if item.catalog_item_id and item.price_source == "tariff":
            apply_tariff(ctx, item, pricing_context(ctx, version))
        else:
            item.factor_volume = item.factor_floors = item.factor_difficulty = item.factor_location = Decimal("1")
        data.pop("factors_manual")
    if "chapter_id" in data:
        chapter = get_chapter(ctx, version, data.pop("chapter_id"))
        if chapter.id != item.chapter_id:
            item.chapter_id = chapter.id
            item.position = _next_position(ctx, QuoteItem, chapter_id=chapter.id)
    for key, value in data.items():
        setattr(item, key, value)
    ctx.db.flush()


def duplicate_item(ctx: Ctx, version: QuoteVersion, item: QuoteItem) -> QuoteItem:
    """Duplica una partida con sus recursos y excepciones de materiales."""
    skip = {"id", "created_at", "updated_at", "position"}
    data = {c.key: getattr(item, c.key) for c in QuoteItem.__table__.columns if c.key not in skip}
    data["covers_codes"] = list(item.covers_codes or [])
    clone = QuoteItem(**data, position=_next_position(ctx, QuoteItem, chapter_id=item.chapter_id))
    ctx.db.add(clone)
    ctx.db.flush()
    clone_children(ctx, item.id, clone)
    return clone


def clone_children(ctx: Ctx, source_item_id: uuid.UUID, target: QuoteItem) -> None:
    """Copia recursos y excepciones de una partida a otra, remapeando los identificadores de recurso."""
    mapping: dict[str, str] = {}
    for res in ctx.db.execute(select(ItemResource).where(ItemResource.item_id == source_item_id)
                              .order_by(ItemResource.position)).scalars():
        new = ItemResource(
            company_id=ctx.company_id, version_id=target.version_id, item_id=target.id, resource_id=res.resource_id,
            position=res.position, code=res.code, name=res.name, type=res.type, unit=res.unit,
            quantity_per_unit=res.quantity_per_unit, unit_cost=res.unit_cost,
        )
        ctx.db.add(new)
        ctx.db.flush()
        mapping[f"resource:{res.id}"] = f"resource:{new.id}"
    for a in ctx.db.execute(select(MaterialAssignment).where(MaterialAssignment.item_id == source_item_id)).scalars():
        ctx.db.add(MaterialAssignment(
            company_id=ctx.company_id, version_id=target.version_id, item_id=target.id,
            target=mapping.get(a.target, a.target), responsible=a.responsible, note=a.note,
        ))
    ctx.db.flush()


def set_item_resources(ctx: Ctx, version: QuoteVersion, item: QuoteItem, lines: list[dict]) -> None:
    """Sustituye la descomposición de la partida conservando los ids existentes (y sus excepciones)."""
    existing = {r.id: r for r in ctx.db.execute(select(ItemResource).where(ItemResource.item_id == item.id)).scalars()}
    keep: set[uuid.UUID] = set()
    seen_resources: set[uuid.UUID] = set()
    for position, line in enumerate(lines):
        master = None
        if line.get("resource_id"):
            if line["resource_id"] in seen_resources:
                raise Unprocessable("Hay recursos repetidos en la partida", code="DUPLICATE_RESOURCE")
            seen_resources.add(line["resource_id"])
            master = ctx.db.get(Resource, line["resource_id"])
            if master is None or master.company_id != ctx.company_id:
                raise NotFound("Recurso no encontrado")
        values = {
            "resource_id": master.id if master else None,
            "code": line.get("code") or (master.code if master else ""),
            "name": line.get("name") or (master.name if master else None),
            "type": line.get("type") or (master.type if master else None),
            "unit": line.get("unit") or (master.unit if master else None),
            "unit_cost": line["unit_cost"] if line.get("unit_cost") is not None else (master.unit_cost if master else None),
            "quantity_per_unit": line["quantity_per_unit"], "position": position,
        }
        if not values["name"] or not values["type"] or not values["unit"] or values["unit_cost"] is None:
            raise Unprocessable("Cada recurso necesita nombre, tipo, unidad y coste unitario")
        row = existing.get(line["id"]) if line.get("id") else None
        if row:
            for key, value in values.items():
                setattr(row, key, value)
            keep.add(row.id)
        else:
            row = ItemResource(company_id=ctx.company_id, version_id=version.id, item_id=item.id, **values)
            ctx.db.add(row)
            ctx.db.flush()
            keep.add(row.id)
    for rid, row in existing.items():
        if rid not in keep:
            ctx.db.execute(delete(MaterialAssignment).where(
                MaterialAssignment.item_id == item.id, MaterialAssignment.target == f"resource:{rid}"))
            ctx.db.delete(row)
    ctx.db.flush()


def _validate_targets(ctx: Ctx, assignments: dict[str, str], item: QuoteItem | None) -> None:
    resource_ids = set()
    if item is not None:
        resource_ids = {str(r) for r in ctx.db.execute(
            select(ItemResource.id).where(ItemResource.item_id == item.id)).scalars()}
    for target, responsible in assignments.items():
        if responsible not in RESPONSIBLES:
            raise Unprocessable(f"Responsable no válido: {responsible}")
        if target == "*":
            continue
        kind, _, value = target.partition(":")
        if kind == "type" and value in RESOURCE_TYPES:
            continue
        if kind == "resource" and item is not None and value in resource_ids:
            continue
        raise Unprocessable(f"Destino de asignación no válido: {target}")


def set_assignments(ctx: Ctx, version: QuoteVersion, item: QuoteItem | None, assignments: dict[str, str]) -> None:
    """Sustituye la configuración global (item=None) o las excepciones de una partida."""
    _validate_targets(ctx, assignments, item)
    stmt = delete(MaterialAssignment).where(MaterialAssignment.version_id == version.id)
    stmt = stmt.where(MaterialAssignment.item_id == item.id) if item else stmt.where(MaterialAssignment.item_id.is_(None))
    ctx.db.execute(stmt)
    for target, responsible in assignments.items():
        ctx.db.add(MaterialAssignment(company_id=ctx.company_id, version_id=version.id,
                                      item_id=item.id if item else None, target=target, responsible=responsible))
    ctx.db.flush()


def reorder(ctx: Ctx, version: QuoteVersion, chapters: list[uuid.UUID] | None, items: dict[uuid.UUID, list[uuid.UUID]] | None) -> None:
    if chapters is not None:
        rows = {c.id: c for c in ctx.db.execute(select(QuoteChapter).where(QuoteChapter.version_id == version.id)).scalars()}
        if set(chapters) != set(rows):
            raise Unprocessable("La lista de capítulos no coincide con la del presupuesto")
        for position, cid in enumerate(chapters):
            rows[cid].position = position
    if items:
        rows_i = {i.id: i for i in ctx.db.execute(select(QuoteItem).where(QuoteItem.version_id == version.id)).scalars()}
        for chapter_id, ids in items.items():
            get_chapter(ctx, version, chapter_id)
            for position, iid in enumerate(ids):
                if iid not in rows_i:
                    raise NotFound("Partida no encontrada")
                rows_i[iid].chapter_id = chapter_id
                rows_i[iid].position = position
    ctx.db.flush()


def patch_version(ctx: Ctx, version: QuoteVersion, data: dict) -> None:
    if COST_VERSION_FIELDS & data.keys() and not ctx.can("costs.view"):
        raise Forbidden("No tiene permiso para modificar parámetros de coste y margen")
    if {"target_margin_pct", "min_margin_pct", "max_discount_pct"} & data.keys() and not ctx.can("quotes.approve"):
        raise Forbidden("Solo dirección puede cambiar los márgenes y límites de esta oferta")
    if "tax_mode" in data or "tax_rate" in data:
        from app.domain.taxes import DEFAULT_RATES

        mode = data.get("tax_mode", version.tax_mode)
        if "tax_mode" in data and "tax_rate" not in data and mode in DEFAULT_RATES:
            data["tax_rate"] = DEFAULT_RATES[mode]
        if mode in ("inversion_sujeto_pasivo", "exento"):
            data["tax_rate"] = Decimal("0")
        # Cualquier cambio fiscal exige volver a validar.
        if "tax_validated" not in data:
            data["tax_validated"] = False
    context_changed = any(k in data and data[k] != getattr(version, k) for k in CONTEXT_FIELDS)
    for key, value in data.items():
        setattr(version, key, value)
    ctx.db.flush()
    if context_changed:
        reprice_version(ctx, version)


def default_price_date() -> date:
    return date.today()
