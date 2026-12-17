import { defineConfig, devices } from "@playwright/test";

/**
 * Pruebas de extremo a extremo contra una instalación en marcha (frontend + API + PostgreSQL) con los
 * datos de demostración cargados (SEED_DEMO=1). Variables:
 *   E2E_BASE_URL        URL del frontend (por defecto http://localhost:3000)
 *   E2E_ADMIN_EMAIL     usuario administrador
 *   E2E_SALES_EMAIL     usuario comercial sin permiso de costes
 *   E2E_PASSWORD        contraseña de ambos
 *   E2E_CHROMIUM_PATH   ejecutable de Chromium ya instalado (opcional)
 */
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [["list"]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000",
    locale: "es-ES",
    trace: "off",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1440, height: 900 },
        launchOptions: process.env.E2E_CHROMIUM_PATH ? { executablePath: process.env.E2E_CHROMIUM_PATH } : {},
      },
    },
  ],
});
