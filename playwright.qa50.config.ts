import { defineConfig, devices } from "@playwright/test"

/**
 * QA50 campaign (50 fictional candidates) against the ISOLATED staging server on http://localhost:3003, which serves a
 * production build with the `pg` profile (meptor_mis_test, restricted roles, verified identity). Start it first:
 *   MIS_PG_DIST_DIR=.next-qa50 node scripts/with-env.mjs pg next build
 *   MIS_PG_DIST_DIR=.next-qa50 node scripts/with-env.mjs pg next start --port 3003
 * There is deliberately no webServer entry and no way to point this at another host.
 */
export default defineConfig({
  testDir: "./e2e/qa50",
  testMatch: ["*.spec.ts"],
  timeout: 300_000,
  expect: { timeout: 30_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"], ["json", { outputFile: "artifacts/qa50/results/playwright.json" }]],
  outputDir: "artifacts/qa50/test-output",
  use: {
    baseURL: "http://localhost:3003",
    channel: process.env.E2E_CHANNEL || "msedge",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "desktop", use: { ...devices["Desktop Edge"], viewport: { width: 1440, height: 900 } } }],
})
