"""Generación de ofertas: HTML (Jinja2) -> PDF (Chromium vía Playwright).

El documento se construye siempre a partir del snapshot de la versión y nunca contiene costes,
márgenes ni recursos valorados.
"""
from __future__ import annotations

import base64
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from functools import lru_cache
from pathlib import Path

from jinja2 import Environment, FileSystemLoader, select_autoescape
from markupsafe import Markup

from app.core.config import get_settings
from app.core.errors import AppError
from app.domain.enums import UNIT_LABELS

TEMPLATES = Path(__file__).resolve().parent.parent / "templates"
FONTS = Path(__file__).resolve().parent.parent / "assets" / "fonts"

# Inter (SIL OFL 1.1) viaja con la aplicación y se incrusta en el documento: el PDF sale igual
# en cualquier servidor, sin depender de las tipografías instaladas en el sistema. Se usan pesos
# estáticos (no la variable) para que Chromium los incruste como TrueType y no como Type 3.
_FONT_WEIGHTS = (400, 600, 700)
_FONT_SUBSETS = (
    ("latin-ext",
     "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,"
     "U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C4,U+2113,U+2C60-2C7F,U+A720-A7FF"),
    ("latin",
     "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,"
     "U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD"),
)


@lru_cache
def font_css() -> str:
    """@font-face de Inter con los ficheros incrustados en base64 (cadena vacía si faltan)."""
    rules = []
    for weight in _FONT_WEIGHTS:
        for subset, unicode_range in _FONT_SUBSETS:
            path = FONTS / f"inter-{subset}-{weight}-normal.woff2"
            if not path.is_file():
                continue
            data = base64.b64encode(path.read_bytes()).decode("ascii")
            rules.append(
                f"@font-face{{font-family:Inter;font-style:normal;font-weight:{weight};font-display:block;"
                f"src:url(data:font/woff2;base64,{data}) format('woff2');unicode-range:{unicode_range};}}"
            )
    return "".join(rules)


def _dec(value) -> Decimal | None:
    if value is None or value == "":
        return None
    try:
        return Decimal(str(value))
    except InvalidOperation:
        return None


def fmt_number(value, decimals: int = 2) -> str:
    d = _dec(value)
    if d is None:
        return "—"
    text = f"{d:,.{decimals}f}"
    return text.replace(",", "\u00a0").replace(".", ",").replace("\u00a0", ".")


def fmt_money(value) -> str:
    return "—" if _dec(value) is None else f"{fmt_number(value, 2)}\u00a0€"


def fmt_qty(value) -> str:
    """Cantidades: sin decimales si es entera; si no, 2 o 3 decimales."""
    d = _dec(value)
    if d is None:
        return "—"
    q = d.quantize(Decimal("0.001"))
    if q == q.to_integral():
        return fmt_number(q, 0)
    return fmt_number(q, 2 if (q * 100) == (q * 100).to_integral() else 3)


def fmt_pct(value) -> str:
    d = _dec(value)
    if d is None:
        return "—"
    return f"{fmt_number(d, 0 if d == d.to_integral() else 2)}\u00a0%"


def fmt_date(value) -> str:
    if not value:
        return "—"
    if isinstance(value, str):
        try:
            value = datetime.fromisoformat(value)
        except ValueError:
            return value
    if isinstance(value, datetime | date):
        return value.strftime("%d/%m/%Y")
    return str(value)


@lru_cache
def _env() -> Environment:
    env = Environment(loader=FileSystemLoader(str(TEMPLATES)), autoescape=select_autoescape(["html"]),
                      trim_blocks=True, lstrip_blocks=True)
    env.filters.update(money=fmt_money, qty=fmt_qty, pct=fmt_pct, date=fmt_date, number=fmt_number,
                       unit=lambda u: UNIT_LABELS.get(u, u))
    return env


def render_offer_html(snapshot: dict, kind: str, draft: bool = False) -> str:
    state = snapshot["state"]
    chapters = []
    for chapter in state["chapters"]:
        items = [i for i in state["items"] if i["chapter_id"] == chapter["id"]]
        if items:
            chapters.append({**chapter, "items": items})
    obligations = state.get("obligations", [])
    return _env().get_template("offer.html").render(
        s=snapshot, state=state, quote=state["quote"], version=state["version"], totals=state["totals"],
        chapters=chapters, detailed=(kind == "detailed"), draft=draft, font_css=Markup(font_css()),
        client_supplied=[o for o in obligations if o["responsible"] == "client"],
        not_included=[o for o in obligations if o["responsible"] == "not_included"],
        has_discount=_dec(state["totals"]["discount_total"]) not in (None, Decimal("0.00"), Decimal(0)),
        show_line_discount=any(_dec(i.get("discount")) not in (None, Decimal(0)) for i in state["items"]),
    )


def html_to_pdf(html: str, footer_left: str = "") -> bytes:
    try:
        from playwright.sync_api import sync_playwright
    except ImportError as exc:  # pragma: no cover
        raise AppError("Playwright no está instalado en el servidor", code="PDF_UNAVAILABLE", status_code=503) from exc
    footer = (
        f'<style>{font_css()}</style>'
        '<div style="width:100%;font-size:7px;color:#8a94a3;padding:0 14mm;display:flex;'
        'justify-content:space-between;font-family:Inter,Arial,sans-serif;">'
        f'<span>{footer_left}</span>'
        '<span>Página <span class="pageNumber"></span> de <span class="totalPages"></span></span></div>'
    )
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(
                executable_path=get_settings().pdf_chromium_executable or None,
                args=["--no-sandbox", "--disable-dev-shm-usage"],
            )
            try:
                page = browser.new_page()
                page.set_content(html, wait_until="load")
                page.evaluate("document.fonts.ready.then(() => true)")
                return page.pdf(
                    format="A4", print_background=True, display_header_footer=True, header_template="<span></span>",
                    footer_template=footer, margin={"top": "14mm", "bottom": "18mm", "left": "0", "right": "0"},
                )
            finally:
                browser.close()
    except AppError:
        raise
    except Exception as exc:
        raise AppError(f"No se pudo generar el PDF: {exc.__class__.__name__}", code="PDF_FAILED", status_code=503) from exc


def render_offer_pdf(snapshot: dict, kind: str, draft: bool = False) -> bytes:
    import html as html_lib

    state = snapshot["state"]
    left = f'{state["quote"]["number"]} · v{state["version"]["version_number"]}'
    if draft:
        left += " · BORRADOR SIN VALIDEZ CONTRACTUAL"
    elif snapshot.get("hash_preview"):
        left += f' · {snapshot["hash_preview"]}'
    return html_to_pdf(render_offer_html(snapshot, kind, draft), html_lib.escape(left))
