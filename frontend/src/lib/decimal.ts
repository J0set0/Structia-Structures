/**
 * Formato y lectura de cifras SIN coma flotante.
 *
 * La API envía importes y cantidades como cadenas decimales («42134.40»). Aquí se formatean y se leen
 * operando sobre la cadena (BigInt), de modo que la interfaz nunca introduce errores de redondeo.
 * Ningún cálculo económico vinculante se hace en el navegador: los importes siempre los calcula el
 * servidor. La única operación disponible aquí (`mulDecimal`) es exacta y se usa para adelantar una
 * estimación en pantalla antes de guardar.
 */

export type DecimalLike = string | number | null | undefined;

const DECIMAL_RE = /^-?\d+(\.\d+)?$/;

/** Normaliza a cadena decimal canónica o devuelve null si no es un número válido. */
export function toDecimalString(value: DecimalLike): string | null {
  if (value === null || value === undefined || value === "") return null;
  const text = typeof value === "number" ? (Number.isFinite(value) ? value.toString() : "") : value.trim();
  if (/e/i.test(text)) {
    const n = Number(text);
    return Number.isFinite(n) ? n.toFixed(6) : null;
  }
  return DECIMAL_RE.test(text) ? text : null;
}

/** Redondea (mitad hacia arriba, lejos de cero) a `decimals` y devuelve signo, parte entera y decimal. */
function roundParts(text: string, decimals: number): { negative: boolean; int: string; frac: string } {
  const negative = text.startsWith("-");
  const [intPart, fracPart = ""] = (negative ? text.slice(1) : text).split(".");
  const padded = (fracPart + "0".repeat(decimals + 1)).slice(0, decimals + 1);
  let scaled = BigInt(intPart + padded);
  scaled = (scaled + BigInt(5)) / BigInt(10);
  const digits = scaled.toString().padStart(decimals + 1, "0");
  const int = digits.slice(0, digits.length - decimals) || "0";
  const frac = decimals ? digits.slice(-decimals) : "";
  const isZero = /^0*$/.test(int + frac);
  return { negative: negative && !isZero, int, frac };
}

function group(int: string): string {
  return int.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

/** «42134.4» → «42.134,40» */
export function formatDecimal(value: DecimalLike, decimals = 2, options: { trim?: boolean } = {}): string {
  const text = toDecimalString(value);
  if (text === null) return "—";
  const { negative, int, frac } = roundParts(text, decimals);
  let fraction = frac;
  if (options.trim) fraction = fraction.replace(/0+$/, "");
  return `${negative ? "−" : ""}${group(int)}${fraction ? "," + fraction : ""}`;
}

/** Importe monetario: «38400» → «38.400,00 €» */
export function formatMoney(value: DecimalLike): string {
  const text = formatDecimal(value, 2);
  return text === "—" ? text : `${text} €`;
}

/** Precio unitario: muestra 2 decimales y hasta 6 si son significativos («52.668» → «52,668 €»). */
export function formatUnitPrice(value: DecimalLike): string {
  const text = toDecimalString(value);
  if (text === null) return "—";
  const significant = (text.split(".")[1] ?? "").replace(/0+$/, "").length;
  return `${formatDecimal(text, Math.min(Math.max(significant, 2), 6))} €`;
}

/** Cantidad o medición: sin ceros sobrantes («800.000000» → «800», «120.5» → «120,5»). */
export function formatQuantity(value: DecimalLike, maxDecimals = 3): string {
  return formatDecimal(value, maxDecimals, { trim: true });
}

/** Porcentaje: «31.65» → «31,65 %» */
export function formatPercent(value: DecimalLike, decimals = 2): string {
  const text = formatDecimal(value, decimals);
  return text === "—" ? text : `${text} %`;
}

/** Coeficiente: «0.950000» → «0,95» (mínimo dos decimales). */
export function formatFactor(value: DecimalLike): string {
  const text = toDecimalString(value);
  if (text === null) return "—";
  const significant = (text.split(".")[1] ?? "").replace(/0+$/, "").length;
  return formatDecimal(text, Math.min(Math.max(significant, 2), 6));
}

/** Valor para un campo de edición: coma decimal, sin separador de miles ni ceros sobrantes. */
export function toInputValue(value: DecimalLike, minDecimals = 0): string {
  const text = toDecimalString(value);
  if (text === null) return "";
  const negative = text.startsWith("-");
  const [int, frac = ""] = (negative ? text.slice(1) : text).split(".");
  let fraction = frac.replace(/0+$/, "");
  if (fraction.length < minDecimals) fraction = fraction.padEnd(minDecimals, "0");
  return `${negative ? "-" : ""}${int}${fraction ? "," + fraction : ""}`;
}

export type ParsedDecimal =
  | { ok: true; value: string | null }
  | { ok: false; reason: "invalid" | "ambiguous" };

/**
 * Lee lo que escribe el usuario («1.234,56», «1234,56», «1234.56») y devuelve una cadena decimal.
 * «1.234» es ambiguo (¿mil doscientos treinta y cuatro o uno coma dos tres cuatro?): se rechaza en
 * lugar de adivinar, porque un error de ×1000 en una medición o un precio no puede pasar inadvertido.
 */
export function parseDecimalInput(input: string): ParsedDecimal {
  let text = input.replace(/\s|€|%/g, "").replace(/^−/, "-");
  if (text === "") return { ok: true, value: null };
  if (!/^-?[\d.,]+$/.test(text)) return { ok: false, reason: "invalid" };

  const commas = (text.match(/,/g) ?? []).length;
  const dots = (text.match(/\./g) ?? []).length;
  if (commas > 1) return { ok: false, reason: "invalid" };

  if (commas === 1) {
    // La coma es el separador decimal; los puntos, si los hay, deben ser separadores de miles bien formados.
    const [intPart, fracPart] = text.split(",");
    if (dots > 0 && !/^-?\d{1,3}(\.\d{3})+$/.test(intPart)) return { ok: false, reason: "invalid" };
    text = `${intPart.replace(/\./g, "")}.${fracPart}`;
  } else if (dots > 1) {
    if (!/^-?\d{1,3}(\.\d{3})+$/.test(text)) return { ok: false, reason: "invalid" };
    text = text.replace(/\./g, "");
  } else if (dots === 1) {
    if (/^-?[1-9]\d{0,2}\.\d{3}$/.test(text)) return { ok: false, reason: "ambiguous" };
  }

  if (text.endsWith(".")) text = text.slice(0, -1);
  if (text.startsWith(".")) text = `0${text}`;
  if (text.startsWith("-.")) text = `-0${text.slice(1)}`;
  if (!DECIMAL_RE.test(text)) return { ok: false, reason: "invalid" };

  // Forma canónica: sin ceros a la izquierda ni «-0».
  const negative = text.startsWith("-");
  const [int, frac] = (negative ? text.slice(1) : text).split(".");
  const cleanInt = int.replace(/^0+(?=\d)/, "");
  const canonical = frac !== undefined ? `${cleanInt}.${frac}` : cleanInt;
  const isZero = /^[0.]*$/.test(canonical);
  return { ok: true, value: `${negative && !isZero ? "-" : ""}${canonical}` };
}

export const DECIMAL_ERRORS: Record<"invalid" | "ambiguous", string> = {
  invalid: "Número no válido",
  ambiguous: "Formato ambiguo: escriba 1234 o 1,234",
};

/** Compara dos cadenas decimales por valor («48» = «48.000000»). */
export function sameDecimal(a: DecimalLike, b: DecimalLike): boolean {
  const left = toDecimalString(a);
  const right = toDecimalString(b);
  if (left === null || right === null) return left === right;
  const norm = (t: string) => {
    const negative = t.startsWith("-");
    const [int, frac = ""] = (negative ? t.slice(1) : t).split(".");
    const body = `${int.replace(/^0+(?=\d)/, "")}.${frac.replace(/0+$/, "")}`;
    return (negative && !/^[0.]*$/.test(body) ? "-" : "") + body;
  };
  return norm(left) === norm(right);
}

/** Signo de una cadena decimal: -1, 0 o 1. */
export function decimalSign(value: DecimalLike): -1 | 0 | 1 {
  const text = toDecimalString(value);
  if (text === null || /^-?[0.]*$/.test(text)) return 0;
  return text.startsWith("-") ? -1 : 1;
}

/** Compara dos cadenas decimales sin coma flotante: -1 si a < b, 0 si son iguales, 1 si a > b. */
export function compareDecimal(a: DecimalLike, b: DecimalLike): -1 | 0 | 1 {
  const left = toDecimalString(a) ?? "0";
  const right = toDecimalString(b) ?? "0";
  const scale = Math.max((left.split(".")[1] ?? "").length, (right.split(".")[1] ?? "").length);
  const toBig = (text: string) => {
    const negative = text.startsWith("-");
    const [int, frac = ""] = (negative ? text.slice(1) : text).split(".");
    const value = BigInt(int + frac.padEnd(scale, "0"));
    return negative ? -value : value;
  };
  const x = toBig(left);
  const y = toBig(right);
  return x < y ? -1 : x > y ? 1 : 0;
}

/**
 * Producto exacto de dos cadenas decimales, redondeado (mitad hacia arriba) a `decimals`.
 * Solo para estimaciones en pantalla: «800» × «52.668» → «42134.40».
 */
export function mulDecimal(a: DecimalLike, b: DecimalLike, decimals = 2): string | null {
  const left = toDecimalString(a);
  const right = toDecimalString(b);
  if (left === null || right === null) return null;
  const split = (text: string) => {
    const negative = text.startsWith("-");
    const [int, frac = ""] = (negative ? text.slice(1) : text).split(".");
    return { negative, digits: BigInt(int + frac), scale: frac.length };
  };
  const x = split(left);
  const y = split(right);
  const scale = x.scale + y.scale;
  const product = (x.digits * y.digits).toString().padStart(scale + 1, "0");
  const exact = scale ? `${product.slice(0, product.length - scale)}.${product.slice(-scale)}` : product;
  const { negative, int, frac } = roundParts(x.negative !== y.negative ? `-${exact}` : exact, decimals);
  return `${negative ? "-" : ""}${int.replace(/^0+(?=\d)/, "")}${frac ? "." + frac : ""}`;
}
