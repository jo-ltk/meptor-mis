import { defineConfig } from "@playwright/test"
import { resolveStagingBaseUrl } from "./src/lib/release/staging-url"

// Validation runs while loading the config, before Playwright can create a browser or issue requests.
const baseURL = resolveStagingBaseUrl(process.env)
if (!process.env.STAGING_QA_EMAIL || !process.env.STAGING_QA_PASSWORD) {
  throw new Error("STAGING_QA_EMAIL and STAGING_QA_PASSWORD are required; no browser test was started.")
}

export default defineConfig({
  testDir: "./e2e/staging",
  testMatch: "auth-smoke.spec.ts",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  forbidOnly: true,
  maxFailures: 1,
  workers: 1,
  retries: 0,
  preserveOutput: "never",
  reporter: [["list", { printSteps: false }]],
  outputDir: process.env.STAGING_PLAYWRIGHT_OUTPUT_DIR || undefined,
  use: {
    baseURL,
    browserName: "chromium",
    channel: process.env.E2E_CHANNEL || "msedge",
    headless: true,
    screenshot: "off",
    video: "off",
    trace: "off",
    actionTimeout: 15_000,
    navigationTimeout: 20_000,
  },
})
