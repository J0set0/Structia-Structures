import { z } from "zod";

/** Esquemas de validación compartidos por los formularios. */

export const requiredText = (label = "Este campo") => z.string().trim().min(1, `${label} es obligatorio`);

export const optionalText = z
  .string()
  .trim()
  .transform((value) => (value === "" ? null : value))
  .nullable()
  .optional();

export const optionalEmail = z
  .string()
  .trim()
  .refine((value) => value === "" || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value), "Correo electrónico no válido")
  .transform((value) => (value === "" ? null : value))
  .nullable()
  .optional();

export const emailSchema = z.string().trim().min(1, "Introduzca su correo electrónico").regex(/^[^@\s]+@[^@\s]+$/, "Correo electrónico no válido");

/** Misma política que el servidor: mínimo 10 caracteres y no solo letras ni solo cifras. */
export const passwordSchema = z
  .string()
  .min(10, "Mínimo 10 caracteres")
  .refine((value) => !/^\d+$/.test(value) && !/^\p{L}+$/u.test(value), "Debe combinar letras y números o símbolos");

/** Cadena decimal no negativa («1234.5») ya normalizada por DecimalInput. */
export const decimalString = z.string().regex(/^\d+(\.\d+)?$/, "Número no válido");
export const optionalDecimal = decimalString.nullable().optional();

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, "Introduzca su contraseña"),
});
export type LoginValues = z.infer<typeof loginSchema>;

export const forgotSchema = z.object({ email: emailSchema });
export type ForgotValues = z.infer<typeof forgotSchema>;

export const resetSchema = z
  .object({ password: passwordSchema, confirm: z.string() })
  .refine((values) => values.password === values.confirm, { path: ["confirm"], message: "Las contraseñas no coinciden" });
export type ResetValues = z.infer<typeof resetSchema>;

export const changePasswordSchema = z
  .object({ current_password: z.string().min(1, "Introduzca su contraseña actual"), new_password: passwordSchema, confirm: z.string() })
  .refine((values) => values.new_password === values.confirm, { path: ["confirm"], message: "Las contraseñas no coinciden" });
export type ChangePasswordValues = z.infer<typeof changePasswordSchema>;
