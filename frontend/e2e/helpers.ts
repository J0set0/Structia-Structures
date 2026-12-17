import { expect, type Page } from "@playwright/test";

export const ADMIN = process.env.E2E_ADMIN_EMAIL ?? "admin@livanza.example";
export const SALES = process.env.E2E_SALES_EMAIL ?? "comercial@livanza.demo.example";
const PASSWORD = process.env.E2E_PASSWORD ?? "Structia-Demo-2026";

export async function login(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Correo electrónico").fill(email);
  await page.getByLabel("Contraseña").fill(PASSWORD);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

/** Sección del editor (Mediciones, Materiales, Vista comercial…). */
export async function openSection(page: Page, name: string): Promise<void> {
  await page.getByRole("navigation", { name: "Secciones del presupuesto" }).getByRole("button", { name }).click();
}
