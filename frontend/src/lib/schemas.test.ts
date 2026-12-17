import { describe, expect, it } from "vitest";

import { decimalString, emailSchema, passwordSchema } from "./schemas";

describe("validaciones de formulario", () => {
  it("exige contraseñas de al menos 10 caracteres que no sean solo letras o solo cifras", () => {
    expect(passwordSchema.safeParse("corta-1").success).toBe(false);
    expect(passwordSchema.safeParse("sololetrasaqui").success).toBe(false);
    expect(passwordSchema.safeParse("12345678901").success).toBe(false);
    expect(passwordSchema.safeParse("Structia-Demo-2026").success).toBe(true);
  });

  it("valida el correo", () => {
    expect(emailSchema.safeParse("ana@livanza.example").success).toBe(true);
    expect(emailSchema.safeParse("ana@").success).toBe(false);
    expect(emailSchema.safeParse("").success).toBe(false);
  });

  it("solo admite cadenas decimales canónicas, sin signo ni notación científica", () => {
    expect(decimalString.safeParse("42134.40").success).toBe(true);
    for (const text of ["42134,40", "-1", "1e3", "", "1."]) {
      expect(decimalString.safeParse(text).success, text).toBe(false);
    }
  });
});
