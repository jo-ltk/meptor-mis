import { defineConfig, devices } from "@playwright/test"

/**
 * Browser tests run against an isolated server (port 3002) with a throw-away database
 * (.data/pglite-e2e, recreated each run). They never touch the dev, demo or production data.
 * Uses the locally installed Microsoft Edge (no browser download); set E2E_CHANNEL=chrome to change.
 */
export default defineConfig({
  testDir: "./e2e",
  // real-PostgreSQL specs run via playwright.pg.config.ts; client-profile (needs MEPTOR_CLIENT_PROFILE), qa50, staging and production specs each have their own explicit config.
  testIgnore: ["pg-*.spec.ts", "client-profile.spec.ts", "production/**", "staging/**", "qa50/**"],
  timeout: 180_000,
  expect: { timeout: 30_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: "http://localhost:3004",
    channel: process.env.E2E_CHANNEL || "msedge",
    trace: "retain-on-failure",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Edge"], viewport: { width: 1440, height: 900 } } },
  ],
  webServer: {
    command: "node scripts/with-env.mjs e2e next dev --port 3004",
    url: "http://localhost:3004/login",
    env: { E2E_BASE_URL: "http://localhost:3004" },
    timeout: 240_000,
    reuseExistingServer: false,
  },
})
