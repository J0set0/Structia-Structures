import { expect, test } from "@playwright/test";

import { login, openSection, SALES } from "./helpers";

const COST_KEYS = ["economics", "imputable_cost", "unit_cost", "margin_pct", "direct_cost", "manual_unit_cost", "estimated_cost"];

/** Los costes y márgenes son confidenciales: sin permiso no llegan al navegador, ni en pantalla ni en la respuesta de la API. */
test("un usuario comercial no recibe costes ni márgenes", async ({ page }) => {
  await login(page, SALES);

  await page.goto("/presupuestos");
  await expect(page.getByRole("columnheader", { name: "Base imponible" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Margen" })).toHaveCount(0);

  // Ficha y editor de un presupuesto de demostración.
  await page.locator("tbody tr").first().click();
  await expect(page).toHaveURL(/\/presupuestos\/[0-9a-f-]{36}$/);
  await expect(page.getByText("Versiones")).toBeVisible();
  await expect(page.getByText("margen", { exact: true })).toHaveCount(0);

  const stateResponse = page.waitForResponse((response) => /\/api\/v1\/quote-versions\/[0-9a-f-]{36}$/.test(response.url()) && response.request().method() === "GET");
  await page.getByRole("link", { name: /^(Abrir|Editar)$/ }).first().click();
  const body = JSON.stringify(await (await stateResponse).json());
  for (const key of COST_KEYS) {
    expect(body, `la respuesta no debe incluir «${key}»`).not.toContain(`"${key}"`);
  }

  await expect(page.getByRole("navigation", { name: "Secciones del presupuesto" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Resumen económico" })).toHaveCount(0);
  await expect(page.getByText(/Rentabilidad/i)).toHaveCount(0);
  await expect(page.getByRole("columnheader", { name: /Coste/ })).toHaveCount(0);
  await openSection(page, "Vista comercial");
  await expect(page.getByText("Base imponible").filter({ visible: true }).first()).toBeVisible();

  // Las pantallas internas de coste muestran «sin permiso», y la API responde 403.
  const forbidden = page.waitForResponse((response) => response.url().includes("/api/v1/resources") && response.status() === 403);
  await page.goto("/recursos");
  await forbidden;
});
