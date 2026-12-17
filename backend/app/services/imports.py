"""Importación Excel/CSV: lectura, mapeo de columnas, validación, detección de duplicados y confirmación.

Flujo: subir (se guardan filas en ``import_jobs``) -> mapear columnas -> previsualizar -> confirmar.
Las tarifas importadas nunca sobrescriben las existentes: crean una nueva vigencia.
"""
from __future__ import annotations

import csv
import io
import unicodedata
import uuid
from dataclasses import dataclass, field
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from typing import Any

from sqlalchemy import func, select

from app.core.deps import Ctx
from app.core.errors import AppError, Unprocessable
from app.models import CatalogItem, Client, PriceTariff, Resource

MAX_ROWS = 5000
MAX_BYTES = 5 * 1024 * 1024
UNITS = {"m2": "m2", "m²": "m2", "m3": "m3", "m³": "m3", "kg": "kg", "ml": "ml", "m": "ml", "ud": "ud",
         "u": "ud", "uds": "ud", "h": "h", "hora": "h", "horas": "h"}
RESOURCE_TYPES = {
    "material": "material", "materiales": "material", "mano de obra": "labor", "labor": "labor", "mo": "labor",
    "maquinaria": "machinery", "machinery": "machinery", "consumible": "consumable", "consumibles": "consumable",
    "consumable": "consumable", "transporte": "transport", "transportes": "transport", "transport": "transport",
    "subcontrata": "subcontract", "subcontratas": "subcontract", "subcontract": "subcontract",
}


def norm(text: Any) -> str:
    value = unicodedata.normalize("NFKD", str(text or "")).encode("ascii", "ignore").decode()
    return " ".join(value.lower().replace("_", " ").split())


def parse_table(filename: str, content: bytes) -> tuple[list[str], list[dict[str, str]]]:
    """Lee la primera hoja de un .xlsx o un .csv y devuelve (columnas, filas como texto)."""
    if len(content) > MAX_BYTES:
        raise Unprocessable("El archivo supera el tamaño máximo de 5 MB")
    name = filename.lower()
    raw: list[list[Any]]
    if name.endswith((".xlsx", ".xlsm")):
        try:
            from openpyxl import load_workbook

            wb = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
            raw = [list(r) for r in wb.worksheets[0].iter_rows(values_only=True)]
        except Exception as exc:
            raise Unprocessable("No se pudo leer el archivo Excel") from exc
    elif name.endswith((".csv", ".txt")):
        text = None
        for encoding in ("utf-8-sig", "cp1252"):
            try:
                text = content.decode(encoding)
                break
            except UnicodeDecodeError:
                continue
        if text is None:
            raise Unprocessable("Codificación de CSV no reconocida")
        sample = text[:4000]
        delimiter = max(";,\t|", key=sample.count)
        raw = list(csv.reader(io.StringIO(text), delimiter=delimiter))
    else:
        raise Unprocessable("Formato no admitido. Use .xlsx o .csv")
    raw = [r for r in raw if any(c not in (None, "") for c in r)]
    if not raw:
        raise Unprocessable("El archivo está vacío")
    header = [str(c).strip() if c not in (None, "") else f"Columna {i + 1}" for i, c in enumerate(raw[0])]
    if len(set(header)) != len(header):
        header = [f"{h} ({i + 1})" if header.count(h) > 1 else h for i, h in enumerate(header)]
    rows = []
    for r in raw[1:MAX_ROWS + 1]:
        cells = list(r) + [None] * (len(header) - len(r))
        rows.append({h: _cell(cells[i]) for i, h in enumerate(header)})
    if len(raw) - 1 > MAX_ROWS:
        raise Unprocessable(f"El archivo supera el máximo de {MAX_ROWS} filas")
    return header, rows


def _cell(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, float):
        # Excel entrega float: se pasa por repr para conservar el valor mostrado sin ruido binario.
        return format(Decimal(repr(value)).normalize(), "f")
    return str(value).strip()


def parse_decimal(text: str) -> Decimal:
    """Admite «1.234,56», «1234.56», «48 €», «12,5 %»."""
    value = (text or "").replace("€", "").replace("%", "").replace("\u00a0", "").replace(" ", "")
    if not value:
        raise ValueError("vacío")
    if "," in value and "." in value:
        value = value.replace(".", "").replace(",", ".") if value.rfind(",") > value.rfind(".") else value.replace(",", "")
    elif "," in value:
        value = value.replace(",", ".")
    try:
        result = Decimal(value)
    except InvalidOperation as exc:
        raise ValueError("número no válido") from exc
    if not result.is_finite():
        raise ValueError("número no válido")
    return result


def parse_date(text: str) -> date:
    value = (text or "").strip()
    for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y", "%d/%m/%y"):
        try:
            return datetime.strptime(value[:10], fmt).date()
        except ValueError:
            continue
    raise ValueError("fecha no válida (use dd/mm/aaaa)")


@dataclass
class FieldSpec:
    key: str
    label: str
    required: bool = False
    synonyms: tuple[str, ...] = ()


@dataclass
class RowResult:
    row: int
    status: str  # valid | duplicate | error
    messages: list[str] = field(default_factory=list)
    values: dict = field(default_factory=dict)


ENTITIES: dict[str, dict] = {
    "clients": {
        "label": "Clientes", "permission": "clients.write",
        "fields": [
            FieldSpec("name", "Nombre", True, ("nombre", "cliente", "nombre comercial", "name")),
            FieldSpec("legal_name", "Razón social", False, ("razon social", "denominacion")),
            FieldSpec("tax_id", "CIF/NIF", False, ("cif", "nif", "cif/nif", "tax id")),
            FieldSpec("email", "Correo", False, ("email", "correo", "e-mail", "mail")),
            FieldSpec("phone", "Teléfono", False, ("telefono", "tel", "movil")),
            FieldSpec("address", "Dirección", False, ("direccion", "domicilio")),
            FieldSpec("city", "Población", False, ("poblacion", "ciudad", "localidad", "municipio")),
            FieldSpec("province", "Provincia", False, ("provincia",)),
            FieldSpec("postal_code", "Código postal", False, ("cp", "codigo postal", "c.p.")),
            FieldSpec("payment_terms", "Forma de pago", False, ("forma de pago", "condiciones de pago")),
        ],
    },
    "resources": {
        "label": "Recursos y materiales", "permission": "resources.write",
        "fields": [
            FieldSpec("code", "Código", True, ("codigo", "ref", "referencia", "code")),
            FieldSpec("name", "Nombre", True, ("nombre", "descripcion", "material", "recurso", "concepto")),
            FieldSpec("type", "Tipo", True, ("tipo", "clase", "naturaleza")),
            FieldSpec("unit", "Unidad", True, ("unidad", "ud", "um")),
            FieldSpec("unit_cost", "Coste unitario", True, ("coste", "coste unitario", "precio", "precio coste", "importe")),
            FieldSpec("supplier", "Proveedor", False, ("proveedor",)),
        ],
    },
    "catalog": {
        "label": "Partidas de catálogo", "permission": "catalog.write",
        "fields": [
            FieldSpec("code", "Código", True, ("codigo", "ref", "referencia", "code")),
            FieldSpec("name", "Nombre", True, ("nombre", "partida", "descripcion corta", "concepto", "resumen")),
            FieldSpec("category", "Categoría", True, ("categoria", "capitulo", "familia")),
            FieldSpec("unit", "Unidad", True, ("unidad", "ud", "um")),
            FieldSpec("description", "Descripción", False, ("descripcion", "descripcion larga", "texto")),
        ],
    },
    "tariffs": {
        "label": "Tarifas", "permission": "tariffs.write",
        "fields": [
            FieldSpec("catalog_code", "Código de partida", True, ("codigo", "partida", "codigo partida", "ref")),
            FieldSpec("base_price", "Precio base", True, ("precio", "precio base", "pvp", "tarifa", "precio venta")),
            FieldSpec("valid_from", "Vigente desde", True, ("desde", "vigente desde", "inicio", "fecha inicio", "fecha")),
            FieldSpec("valid_to", "Vigente hasta", False, ("hasta", "vigente hasta", "fin", "fecha fin")),
            FieldSpec("province", "Provincia", False, ("provincia",)),
            FieldSpec("client_tax_id", "CIF del cliente", False, ("cif cliente", "cliente cif", "nif cliente")),
            FieldSpec("estimated_cost", "Coste estimado", False, ("coste", "coste estimado")),
        ],
    },
}


def suggest_mapping(entity: str, columns: list[str]) -> dict[str, str | None]:
    mapping: dict[str, str | None] = {}
    used: set[str] = set()
    for spec in ENTITIES[entity]["fields"]:
        candidates = {norm(spec.label), norm(spec.key), *(norm(s) for s in spec.synonyms)}
        match = next((c for c in columns if c not in used and norm(c) in candidates), None)
        mapping[spec.key] = match
        if match:
            used.add(match)
    return mapping


def _extract(entity: str, mapping: dict[str, str | None], row: dict[str, str]) -> tuple[dict[str, str], list[str]]:
    values, errors = {}, []
    for spec in ENTITIES[entity]["fields"]:
        column = mapping.get(spec.key)
        value = (row.get(column, "") if column else "").strip()
        if spec.required and not value:
            errors.append(f"Falta «{spec.label}»")
        values[spec.key] = value
    return values, errors


def _money_field(values: dict, key: str, label: str, errors: list[str], required: bool = True) -> Decimal | None:
    raw = values.get(key, "")
    if not raw:
        if required:
            return None  # el error de obligatorio ya está anotado
        return None
    try:
        value = parse_decimal(raw)
    except ValueError:
        errors.append(f"«{label}»: número no válido ({raw})")
        return None
    if value < 0:
        errors.append(f"«{label}» no puede ser negativo")
        return None
    return value.quantize(Decimal("0.000001"))


def validate_rows(ctx: Ctx, entity: str, mapping: dict[str, str | None], rows: list[dict[str, str]]) -> list[RowResult]:
    """Valida todas las filas sin escribir nada. Detecta duplicados contra la base de datos y dentro del archivo."""
    if entity not in ENTITIES:
        raise AppError("Entidad de importación no admitida", status_code=404, code="NOT_FOUND")
    missing = [s.label for s in ENTITIES[entity]["fields"] if s.required and not mapping.get(s.key)]
    if missing:
        raise Unprocessable("Faltan columnas obligatorias por mapear: " + ", ".join(missing), code="MAPPING_INCOMPLETE")
    db = ctx.db
    results: list[RowResult] = []
    seen: set[str] = set()

    if entity == "clients":
        existing_tax = {t for t in db.execute(select(Client.tax_id).where(Client.tax_id.is_not(None))).scalars()}
        existing_names = {norm(n) for n in db.execute(select(Client.name)).scalars()}
    elif entity == "resources":
        existing_codes = {c.upper() for c in db.execute(select(Resource.code)).scalars()}
    elif entity == "catalog":
        existing_codes = {c.upper() for c in db.execute(select(CatalogItem.code)).scalars()}
    else:
        items = {c.code.upper(): c for c in db.execute(select(CatalogItem)).scalars()}
        clients = {c.tax_id: c for c in db.execute(select(Client).where(Client.tax_id.is_not(None))).scalars()}

    for index, row in enumerate(rows, start=2):
        values, errors = _extract(entity, mapping, row)
        result = RowResult(row=index, status="valid", values=values)
        duplicate = None
        if entity == "clients":
            tax = values["tax_id"].replace(" ", "").upper()
            values["tax_id"] = tax
            if values["email"] and "@" not in values["email"]:
                errors.append("Correo no válido")
            key = tax or norm(values["name"])
            if tax and tax in existing_tax:
                duplicate = "Ya existe un cliente con ese CIF/NIF"
            elif not tax and norm(values["name"]) in existing_names:
                duplicate = "Ya existe un cliente con ese nombre"
            elif key in seen:
                duplicate = "Repetido en el archivo"
            seen.add(key)
        elif entity in ("resources", "catalog"):
            code = values["code"].upper()
            unit = UNITS.get(norm(values["unit"]))
            if values["unit"] and not unit:
                errors.append(f"Unidad no admitida: {values['unit']} (use m2, m3, kg, ml, ud, h)")
            values["unit"] = unit or values["unit"]
            if entity == "resources":
                rtype = RESOURCE_TYPES.get(norm(values["type"]))
                if values["type"] and not rtype:
                    errors.append(f"Tipo no admitido: {values['type']}")
                values["type"] = rtype or values["type"]
                cost = _money_field(values, "unit_cost", "Coste unitario", errors)
                values["unit_cost"] = str(cost) if cost is not None else values["unit_cost"]
            if code in existing_codes:
                duplicate = "Ya existe ese código"
            elif code and code in seen:
                duplicate = "Código repetido en el archivo"
            seen.add(code)
        else:  # tariffs
            item = items.get(values["catalog_code"].upper())
            if values["catalog_code"] and not item:
                errors.append(f"No existe la partida {values['catalog_code']} en el catálogo")
            price = _money_field(values, "base_price", "Precio base", errors)
            cost = _money_field(values, "estimated_cost", "Coste estimado", errors, required=False)
            valid_from = valid_to = None
            try:
                valid_from = parse_date(values["valid_from"]) if values["valid_from"] else None
            except ValueError as exc:
                errors.append(f"«Vigente desde»: {exc}")
            try:
                valid_to = parse_date(values["valid_to"]) if values["valid_to"] else None
            except ValueError as exc:
                errors.append(f"«Vigente hasta»: {exc}")
            if valid_from and valid_to and valid_to < valid_from:
                errors.append("El fin de vigencia es anterior al inicio")
            client = None
            if values["client_tax_id"]:
                client = clients.get(values["client_tax_id"].replace(" ", "").upper())
                if not client:
                    errors.append(f"No existe un cliente con CIF {values['client_tax_id']}")
            scope = "client" if client else ("province" if values["province"] else "general")
            values.update(scope=scope, base_price=str(price) if price is not None else values["base_price"],
                          estimated_cost=str(cost) if cost is not None else "",
                          valid_from=valid_from.isoformat() if valid_from else values["valid_from"],
                          valid_to=valid_to.isoformat() if valid_to else "",
                          catalog_item_id=str(item.id) if item else "", client_id=str(client.id) if client else "")
            if item and valid_from and price is not None and not errors:
                key = f"{item.id}|{scope}|{client.id if client else ''}|{norm(values['province'])}|{valid_from}"
                same = db.execute(select(PriceTariff).where(
                    PriceTariff.catalog_item_id == item.id, PriceTariff.scope == scope,
                    PriceTariff.client_id.is_not_distinct_from(client.id if client else None),
                    func.lower(func.coalesce(PriceTariff.province, "")) == (values["province"] if scope == "province" else "").lower(),
                    PriceTariff.valid_from >= valid_from,
                )).scalars().first()
                if same is not None and same.valid_from == valid_from and same.base_price == price:
                    duplicate = "Esa tarifa ya existe con el mismo precio y fecha"
                elif same is not None:
                    errors.append("Existe una tarifa del mismo ámbito con vigencia igual o posterior: "
                                  "no se sobrescriben tarifas históricas")
                elif key in seen:
                    duplicate = "Repetida en el archivo"
                seen.add(key)
        if errors:
            result.status, result.messages = "error", errors
        elif duplicate:
            result.status, result.messages = "duplicate", [duplicate]
        results.append(result)
    return results


def commit_rows(ctx: Ctx, entity: str, results: list[RowResult]) -> int:
    """Inserta únicamente las filas válidas. Duplicados y errores se omiten y quedan en el registro."""
    from app.api.v1.tariffs import insert_tariff

    created = 0
    valid = [r for r in results if r.status == "valid"]
    if entity == "tariffs":
        valid.sort(key=lambda r: r.values["valid_from"])
    for r in valid:
        v = r.values
        if entity == "clients":
            ctx.db.add(Client(
                company_id=ctx.company_id, name=v["name"], legal_name=v["legal_name"] or None,
                tax_id=v["tax_id"] or None, email=v["email"] or None, phone=v["phone"] or None,
                address=v["address"] or None, city=v["city"] or None, province=v["province"] or None,
                postal_code=v["postal_code"] or None, payment_terms=v["payment_terms"] or None,
            ))
        elif entity == "resources":
            ctx.db.add(Resource(
                company_id=ctx.company_id, code=v["code"], name=v["name"], type=v["type"], unit=v["unit"],
                unit_cost=Decimal(v["unit_cost"]), supplier=v["supplier"] or None, cost_updated_on=date.today(),
                pending_validation=True,
            ))
        elif entity == "catalog":
            ctx.db.add(CatalogItem(
                company_id=ctx.company_id, code=v["code"], name=v["name"], category=v["category"], unit=v["unit"],
                description=v["description"] or None,
            ))
        else:
            insert_tariff(ctx, {
                "catalog_item_id": uuid.UUID(v["catalog_item_id"]), "name": f"Importada · {v['catalog_code']}",
                "scope": v["scope"], "province": v["province"] if v["scope"] == "province" else None,
                "client_id": uuid.UUID(v["client_id"]) if v["client_id"] else None, "project_id": None, "base_price": Decimal(v["base_price"]),
                "estimated_cost": Decimal(v["estimated_cost"]) if v["estimated_cost"] and ctx.can("costs.view") else None,
                "valid_from": date.fromisoformat(v["valid_from"]),
                "valid_to": date.fromisoformat(v["valid_to"]) if v["valid_to"] else None,
                "pending_validation": True, "notes": "Importada desde archivo",
            })
        created += 1
    ctx.db.flush()
    return created
