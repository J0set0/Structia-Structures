import { describe, expect, it } from "vitest";

import { formatDate, formatMonth } from "./dates";

describe("fechas", () => {
  it("muestra las fechas de calendario sin desplazarlas por la zona horaria", () => {
    expect(formatDate("2026-12-17")).toBe("17/12/2026");
    expect(formatDate("2026-01-01")).toBe("01/01/2026");
  });

  it("devuelve un guion si no hay fecha o no es válida", () => {
    expect(formatDate(null)).toBe("—");
    expect(formatDate("no-es-fecha")).toBe("—");
  });

  it("abrevia el mes", () => {
    expect(formatMonth("2026-03")).toMatch(/^mar\.? 26$/);
  });
});
