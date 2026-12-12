import { defineConfig, devices } from "@playwright/test"

const port = Number(process.env.E2E_MOBILE_PORT || 3006)
const baseURL = `http://localhost:${port}`
process.env.E2E_BASE_URL = baseURL

/**
 * Device-class pass (pnpm test:e2e:mobile): Mobile Safari (WebKit, iPhone), Android-sized Chromium, tablet (WebKit iPad) and desktop.
 * Runs only e2e/mobile-devices.spec.ts on the isolated PGlite e2e profile (throw-away database, never dev/demo/production data).
 * Emulation is not a real device: it checks layout, target size, input zoom and navigation, not hardware touch or iOS rendering quirks.
 */
export default defineConfig({
  testDir: "./e2e",
  testMatch: ["mobile-devices.spec.ts"],
  timeout: 240_000,
  expect: { timeout: 30_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"], ["json", { outputFile: "test-results/mobile/results.json" }]],
  use: { baseURL, trace: "retain-on-failure" },
  projects: [
    { name: "android-chrome", use: { ...devices["Pixel 7"] } },
    { name: "iphone-safari", use: { ...devices["iPhone 13"] } },
    { name: "tablet-safari", use: { ...devices["iPad (gen 7)"] } },
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
  ],
  webServer: {
    command: `node scripts/with-env.mjs e2e next dev --webpack --port ${port}`,
    port,
    env: { E2E_BASE_URL: baseURL },
    timeout: 240_000,
    reuseExistingServer: false,
  },
  globalSetup: "./e2e/warmup.ts",
})
