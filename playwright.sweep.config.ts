import { defineConfig, devices } from "@playwright/test"

// Runs the CRUD sweep specs against an ALREADY RUNNING prod-mode server (pg profile):
//   node scripts/with-env.mjs pg pnpm start --hostname 127.0.0.1 --port 3003
//   E2E_BASE_URL=http://127.0.0.1:3003 pnpm exec playwright test --config playwright.sweep.config.ts
export default defineConfig({
  testDir: "./e2e/sweep",
  workers: 1,
  timeout: 120_000,
  reporter: "list",
  use: { baseURL: process.env.E2E_BASE_URL || "http://127.0.0.1:3003", ...devices["Desktop Chrome"], trace: "off" },
})
