import { z } from "zod";

const DECIMAL = /^\d+(\.\d{1,6})?$/;

/**
 * Campos decimales para formularios con DecimalInput: el valor es una cadena decimal o null.
 * Se validan sin transformar para que el tipo del formulario y el de salida coincidan.
 */
export const requiredDecimal = (message: string) =>
  z
    .string()
    .nullable()
    .refine((value) => value !== null && value !== "", message)
    .refine((value) => value === null || DECIMAL.test(value), "Número no válido (máximo 6 decimales)");

export const optionalDecimalField = z
  .string()
  .nullable()
  .refine((value) => value === null || value === "" || DECIMAL.test(value), "Número no válido (máximo 6 decimales)");

/** Entero no negativo opcional escrito en un campo de texto. */
export const optionalIntText = (max: number) =>
  z.string().trim().refine((value) => value === "" || (/^\d+$/.test(value) && Number(value) <= max), `Entero entre 0 y ${max}`);

export const optionalEmailText = z
  .string()
  .trim()
  .refine((value) => value === "" || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value), "Correo electrónico no válido");
