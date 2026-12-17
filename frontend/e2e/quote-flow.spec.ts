import { expect, test } from "@playwright/test";

import { ADMIN, login, openSection } from "./helpers";

/**
 * Criterio supremo: de la solicitud a la oferta emitida y su seguimiento en los mínimos pasos,
 * con las cifras exactas del caso obligatorio 2 (48 × 0,95 × 1,05 × 1,10 = 52,668 €/m²; 800 m² = 42.134,40 €).
 */
test("presupuesto rápido por m²: asistente, emisión, aceptación y obra adjudicada", async ({ page }) => {
  const projectName = `Edificio E2E ${Date.now()}`;
  await login(page, ADMIN);

  // --- Asistente · paso 1: cliente y obra nueva
  await page.goto("/presupuestos/nuevo");
  await page.getByRole("button", { name: "Siguiente" }).click();
  await expect(page.getByText("Seleccione un cliente")).toBeVisible();
  await page.getByRole("combobox").first().click();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Crear obra nueva" }).click();
  await page.getByLabel("Nombre de la obra nueva").fill(projectName);
  await expect(page.getByLabel("Título del presupuesto")).toHaveValue(`Estructura ${projectName}`);
  await page.getByRole("button", { name: "Siguiente" }).click();

  // --- Paso 2: condiciones. Una cifra ambigua se rechaza, no se interpreta.
  const surface = page.getByLabel("Superficie de estructura");
  await surface.fill("1.234");
  await page.getByLabel("Plantas").click();
  await expect(page.getByText("Formato ambiguo")).toBeVisible();
  await surface.fill("800");
  await page.getByLabel("Plantas").fill("4");
  await page.getByLabel("Dificultad").selectOption("alta");
  await page.getByLabel("Provincia").fill("Madrid");
  await page.getByRole("button", { name: "Siguiente" }).click();

  // --- Paso 3: precio base con su tarifa y coeficientes
  await page.getByLabel("Partida de tarifa").click();
  await page.getByPlaceholder("Buscar por código o nombre…").fill("EST-M2");
  await page.keyboard.press("Enter");
  await expect(page.getByText("52,668 €/m²")).toBeVisible();
  await expect(page.getByText("42.134,40 €")).toBeVisible();
  await page.getByRole("button", { name: "Siguiente" }).click();

  // --- Paso 4: los materiales los aporta el cliente
  await page.locator("#wizard-material-material").selectOption("client");
  await page.getByRole("button", { name: "Crear y abrir editor" }).click();
  await expect(page).toHaveURL(/\/editor\//);

  // --- Editor: el servidor confirma el importe y avisa del tratamiento fiscal sin validar
  await expect(page.getByText("Base imponible").filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText("42.134,40 €").filter({ visible: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "Emitir oferta" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("El tratamiento fiscal de esta operación está pendiente de validación.")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Emitir oferta" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Cancelar" }).click();

  // --- Vista comercial: validar el tratamiento fiscal
  await openSection(page, "Vista comercial");
  const taxCheck = page.getByRole("checkbox", { name: /He comprobado que este tratamiento fiscal/ });
  await taxCheck.click(); // el estado lo confirma el servidor al guardar
  await expect(taxCheck).toBeChecked();
  await expect(page.getByText("Tratamiento fiscal sin validar")).toHaveCount(0);

  // --- Emitir: la versión queda bloqueada con su PDF y su huella
  await page.getByRole("button", { name: "Emitir oferta" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Emitir oferta" }).click();
  await expect(page.getByText(/emitida/i).first()).toBeVisible({ timeout: 60_000 });
  await openSection(page, "Oferta PDF");
  await expect(page.getByText(/SHA-256 [0-9a-f]{64}/).first()).toBeVisible();

  // --- Ficha del presupuesto: versión íntegra, enviada y aceptada
  await openSection(page, "Mediciones");
  await expect(page.getByLabel(/^Medición de/)).toHaveCount(0); // versión emitida: ya no es editable
  await page.goto("/presupuestos");
  await page.getByText(`Estructura ${projectName}`).click();
  await expect(page).toHaveURL(/\/presupuestos\/[0-9a-f-]{36}$/);
  await expect(page.getByText("Instantánea íntegra")).toBeVisible();

  for (const [option, button] of [
    ["Enviada", "Marcar como enviada"],
    ["Aceptada", "Marcar como aceptada"],
  ] as const) {
    await page.getByRole("button", { name: "Cambiar estado" }).click();
    await page.getByRole("menuitem", { name: option }).click();
    await page.getByRole("button", { name: button }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  await expect(page.getByText("Versión aceptada por el cliente")).toBeVisible();

  // Al aceptar, la obra asociada queda adjudicada con el importe de la versión aceptada, sin pasos extra.
  await expect(page.getByText(/Oferta aceptada y adjudicada a la obra OB-/)).toBeVisible();
  await page.goto("/obras");
  const row = page.getByRole("row").filter({ hasText: projectName });
  await expect(row).toContainText("42.134,40 €");
});
