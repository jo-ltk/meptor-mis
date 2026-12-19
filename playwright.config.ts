import { defineConfig, devices } from "@playwright/test"

import { TEST_PUBLIC_KEY } from "./e2e/licence-test-key"
const port = Number(process.env.E2E_PORT || 3004)
const baseURL = process.env.E2E_BASE_URL || `http://localhost:${port}`
process.env.E2E_BASE_URL = baseURL

/**
 * Browser tests run against an isolated server (default port 3004, configurable via E2E_PORT)
 * with a throw-away database (.data/pglite-e2e, recreated each run). They never touch dev, demo or production data.
 * Uses the locally installed Microsoft Edge (no browser download); set E2E_CHANNEL=chrome to change.
 */
export default defineConfig({
  testDir: "./e2e",
  // Specs with their own environment, seed data, or credentials run via their explicit config.
  testIgnore: ["pg-*.spec.ts", "client-profile.spec.ts", "ui-audit/**", "production/**", "staging/**", "qa50/**"],
  timeout: 180_000,
  expect: { timeout: 30_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL,
    channel: process.env.E2E_CHANNEL || "msedge",
    trace: "retain-on-failure",
  },
  projects: [{ name: "desktop", use: { ...devices["Desktop Edge"], viewport: { width: 1440, height: 900 } } }],
  webServer: {
    command: `node scripts/with-env.mjs e2e next dev --port ${port}`,
    port,
    env: { E2E_BASE_URL: baseURL, E2E_ALLOW_HTTP_CREATE_USER: "1", LICENCE_PUBLIC_KEY: TEST_PUBLIC_KEY, TWO_FACTOR_LOGIN_CHALLENGE: "on" },
    timeout: 240_000,
    reuseExistingServer: false,
  },
  globalSetup: "./e2e/warmup.ts",
})
