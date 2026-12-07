import { execFileSync } from "node:child_process"
import { defineConfig, devices } from "@playwright/test"

function findFreePort(): string {
  return execFileSync(
    process.execPath,
    [
      "-e",
      "const net=require('net');const s=net.createServer();s.listen(0,'127.0.0.1',()=>{process.stdout.write(String(s.address().port));s.close()});",
    ],
    { encoding: "utf8" },
  ).trim()
}

/**
 * Browser tests against REAL PostgreSQL (meptor_mis_test) with the restricted roles meptor_app / meptor_auth /
 * meptor_migrator. `pnpm test:e2e:pg` wipes and re-migrates that disposable database first.
 */
// Playwright re-evaluates this file in every worker process (and again after any worker restart). Pick the port
// once and publish it via the environment, or each worker would choose a different port than the web server uses
// (symptom: ECONNREFUSED on 127.0.0.1:<random port> for every test).
const port = process.env.E2E_PG_PORT || findFreePort()
process.env.E2E_PG_PORT = port
const baseURL = `http://127.0.0.1:${port}`
const setupToken = process.env.E2E_SETUP_TOKEN || "pg-setup-token-not-secret"
process.env.E2E_BASE_URL = baseURL
process.env.E2E_SETUP_TOKEN = setupToken
export default defineConfig({
  testDir: "./e2e",
  testMatch: ["mis.spec.ts", "pg-*.spec.ts", "billing.spec.ts"],
  timeout: 180_000,
  expect: { timeout: 30_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: { baseURL, channel: process.env.E2E_CHANNEL || "msedge", trace: "retain-on-failure" },
  projects: [{ name: "desktop", use: { ...devices["Desktop Edge"], viewport: { width: 1440, height: 900 } } }],
  webServer: {
    command: `node scripts/with-env.mjs pg next dev --hostname 127.0.0.1 --port ${port}`,
    url: `${baseURL}/login`,
    env: {
      E2E_BASE_URL: baseURL,
      E2E_SETUP_TOKEN: setupToken,
      E2E_ALLOW_HTTP_CREATE_USER: "1", // test fixtures only; production refuses HTTP create-user
    },
    timeout: 240_000,
    reuseExistingServer: false,
  },
  globalSetup: "./e2e/warmup.ts",
})
