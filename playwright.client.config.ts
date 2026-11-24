import { defineConfig, devices } from "@playwright/test"

/** Recruitment-client profile smoke test: same throw-away server as playwright.config.ts, with MEPTOR_CLIENT_PROFILE=recruitment. */
export default defineConfig({
  testDir: "./e2e",
  testMatch: ["client-profile.spec.ts"],
  timeout: 180_000,
  expect: { timeout: 30_000 },
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: "http://localhost:3002", channel: process.env.E2E_CHANNEL || "msedge", trace: "retain-on-failure" },
  projects: [{ name: "desktop", use: { ...devices["Desktop Edge"], viewport: { width: 1440, height: 900 } } }],
  webServer: {
    command: "node scripts/with-env.mjs e2e next dev --port 3002",
    url: "http://localhost:3002/login",
    timeout: 240_000,
    reuseExistingServer: false,
    env: { MEPTOR_CLIENT_PROFILE: "recruitment" },
  },
})
