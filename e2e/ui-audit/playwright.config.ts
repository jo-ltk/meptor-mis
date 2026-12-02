import { defineConfig, devices } from "@playwright/test"

export default defineConfig({
  testDir: ".",
  testMatch: ["*.spec.ts"],
  timeout: 180_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"], ["json", { outputFile: "../../test-results/ui-audit/results.json" }]],
  use: {
    baseURL: "http://localhost:3003",
    channel: "msedge",
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "msedge",
      use: { ...devices["Desktop Edge"], viewport: { width: 1440, height: 900 } },
    },
  ],
})
