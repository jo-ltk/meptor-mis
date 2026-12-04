import { defineConfig, devices } from "@playwright/test"

/**
 * Browser tests against REAL PostgreSQL (meptor_mis_test) with the restricted roles meptor_app / meptor_auth /
 * meptor_migrator (port 3003). `pnpm test:e2e:pg` wipes and re-migrates that disposable database first.
 */
process.env.E2E_BASE_URL = "http://localhost:3003"
process.env.E2E_SETUP_TOKEN = "pg-setup-token-not-secret"
export default defineConfig({
  testDir: "./e2e",
  testMatch: ["mis.spec.ts", "pg-*.spec.ts", "billing.spec.ts"],
  timeout: 180_000,
  expect: { timeout: 30_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: "http://localhost:3003", channel: process.env.E2E_CHANNEL || "msedge", trace: "retain-on-failure" },
  projects: [{ name: "desktop", use: { ...devices["Desktop Edge"], viewport: { width: 1440, height: 900 } } }],
  webServer: {
    command: "node scripts/with-env.mjs pg next dev --port 3003",
    url: "http://localhost:3003/login",
    timeout: 240_000,
    reuseExistingServer: process.env.E2E_REUSE === "1",
  },
})
