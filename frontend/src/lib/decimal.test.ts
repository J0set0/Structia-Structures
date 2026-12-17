import { describe, expect, it } from "vitest";

import {
  compareDecimal, decimalSign, formatDecimal, formatFactor, formatMoney, formatPercent, formatQuantity, formatUnitPrice,
  mulDecimal, parseDecimalInput, sameDecimal, toDecimalString, toInputValue,
} from "./decimal";

describe("formato de importes sin coma flotante", () => {
  it("formatea los casos obligatorios del motor económico", () => {
    expect(formatMoney("38400")).toBe("38.400,00 €");
    expect(formatMoney("42134.40")).toBe("42.134,40 €");
    expect(formatMoney("36000.00")).toBe("36.000,00 €");
    expect(formatUnitPrice("52.668000")).toBe("52,668 €");
    expect(formatUnitPrice("48.000000")).toBe("48,00 €");
  });

  it("redondea mitad hacia arriba, también en negativos, sin pasar por float", () => {
    expect(formatDecimal("0.005", 2)).toBe("0,01");
    expect(formatDecimal("1.005", 2)).toBe("1,01"); // con float daría 1,00
    expect(formatDecimal("2.675", 2)).toBe("2,68"); // con float daría 2,67
    expect(formatDecimal("-2.675", 2)).toBe("−2,68");
    expect(formatDecimal("-0.001", 2)).toBe("0,00");
    expect(formatDecimal("999999999999999.995", 2)).toBe("1.000.000.000.000.000,00");
  });

  it("muestra un guion cuando no hay valor", () => {
    expect(formatMoney(null)).toBe("—");
    expect(formatMoney(undefined)).toBe("—");
    expect(formatMoney("abc")).toBe("—");
  });

  it("formatea cantidades, porcentajes y coeficientes", () => {
    expect(formatQuantity("800.000000")).toBe("800");
    expect(formatQuantity("120.500000")).toBe("120,5");
    expect(formatPercent("31.65")).toBe("31,65 %");
    expect(formatFactor("0.950000")).toBe("0,95");
    expect(formatFactor("1.097250")).toBe("1,09725");
  });
});

describe("lectura de cifras tecleadas", () => {
  it("acepta coma decimal y miles con punto cuando no hay ambigüedad", () => {
    expect(parseDecimalInput("1234,5")).toEqual({ ok: true, value: "1234.5" });
    expect(parseDecimalInput("1.234,56")).toEqual({ ok: true, value: "1234.56" });
    expect(parseDecimalInput("  48 ")).toEqual({ ok: true, value: "48" });
    expect(parseDecimalInput("")).toEqual({ ok: true, value: null });
    expect(parseDecimalInput("1.234.567")).toEqual({ ok: true, value: "1234567" });
    // Admite pegar un importe con su símbolo.
    expect(parseDecimalInput("12,50 €")).toEqual({ ok: true, value: "12.50" });
  });

  it("rechaza lo ambiguo en lugar de interpretarlo", () => {
    expect(parseDecimalInput("1.234")).toEqual({ ok: false, reason: "ambiguous" });
  });

  it("rechaza lo que no es un número", () => {
    for (const text of ["abc", "1,2,3", "1e5", "1.23.4", "--4", "12 m2"]) {
      expect(parseDecimalInput(text).ok, text).toBe(false);
    }
  });
});

describe("comparación y normalización", () => {
  it("compara por valor, no por texto", () => {
    expect(sameDecimal("48", "48.000000")).toBe(true);
    expect(sameDecimal("-0", "0.00")).toBe(true);
    expect(sameDecimal("48", "48.000001")).toBe(false);
    expect(sameDecimal(null, "")).toBe(true);
    expect(compareDecimal("15.5", "25")).toBe(-1);
    expect(compareDecimal("25.00", "25")).toBe(0);
    expect(compareDecimal("-1", "-2")).toBe(1);
    expect(decimalSign("0.000000")).toBe(0);
    expect(decimalSign("-0.01")).toBe(-1);
    expect(decimalSign("800")).toBe(1);
  });

  it("normaliza valores de entrada", () => {
    expect(toDecimalString(" 12.50 ")).toBe("12.50");
    expect(toDecimalString("")).toBeNull();
    expect(toDecimalString("12,5")).toBeNull();
    expect(toInputValue("1234.500000")).toBe("1234,5");
    expect(toInputValue(null)).toBe("");
  });
});

describe("estimación exacta en pantalla", () => {
  it("coincide con el motor en el caso obligatorio 2: 800 m² × 52,668 €/m²", () => {
    expect(mulDecimal("800", "52.668000")).toBe("42134.40");
    expect(mulDecimal("800.000000", "48")).toBe("38400.00");
  });

  it("redondea mitad hacia arriba y conserva el signo", () => {
    expect(mulDecimal("0.5", "0.01")).toBe("0.01");
    expect(mulDecimal("1.005", "1")).toBe("1.01");
    expect(mulDecimal("-3", "1.335")).toBe("-4.01");
    expect(mulDecimal("0", "52.668")).toBe("0.00");
    expect(mulDecimal(null, "1")).toBeNull();
  });
});
