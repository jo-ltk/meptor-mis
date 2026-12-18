import { defineConfig } from "@playwright/test"
import { existsSync, readFileSync } from "node:fs"
import { isAbsolute, relative, resolve } from "node:path"
import { tmpdir } from "node:os"

// This legacy config targets the live production origin. Refuse to load it during staging work and require a
// deliberate one-off opt-in before any credential-file read or Playwright setup can occur.
if (process.env.STAGING_BASE_URL || process.env.STAGING_ALLOWED_HOSTS) {
  throw new Error("Production-targeted Playwright config is disabled in staging environments.")
}
if (process.env.ENABLE_PRODUCTION_QA !== "I_ACKNOWLEDGE_THIS_TARGETS_PRODUCTION") {
  throw new Error(
    "Production-targeted Playwright config is disabled unless explicitly acknowledged; use playwright.staging.config.ts for staging.",
  )
}

const productionUrl = "https://meptor-mis.vercel.app"
const credentialFile = "C:/Users/joelt/meptor-secrets/qa-login.env"
const projectRoot = resolve(process.cwd())
const relCredentialPath = relative(projectRoot, credentialFile)
const credentialPathIsOutsideRepo =
  isAbsolute(relCredentialPath) ||
  relCredentialPath === ".." ||
  relCredentialPath.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`)

if (!credentialPathIsOutsideRepo) {
  throw new Error("Production QA credential file must be outside the repository.")
}
if (!existsSync(credentialFile)) {
  throw new Error("Production QA credentials are unavailable: required local credential file was not found; no production test was run.")
}

const expectedNames = new Set(["QA_BASE_URL", "QA_EMAIL", "QA_PASSWORD"])
const parsedCredentials: Record<string, string> = {}
for (const line of readFileSync(credentialFile, "utf8").split(/\r?\n/)) {
  const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/)
  if (!match || !expectedNames.has(match[1])) continue
  let value = match[2]
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    value = value.slice(1, -1)
  }
  parsedCredentials[match[1]] = value
}

if ([...expectedNames].some((name) => !parsedCredentials[name])) {
  throw new Error("Production QA credential file is missing one or more required variables; values are withheld.")
}
const normalizedQaBaseUrl = parsedCredentials.QA_BASE_URL.replace(/^https\\:/, "https:").replace(/[\\/]+$/, "")
if (normalizedQaBaseUrl !== productionUrl) {
  throw new Error("QA_BASE_URL must exactly match the configured production URL; no test was run.")
}

// Credentials remain process-local. Playwright reporters, traces, screenshots, and videos are disabled.
process.env.QA_EMAIL = parsedCredentials.QA_EMAIL
process.env.QA_PASSWORD = parsedCredentials.QA_PASSWORD

export default defineConfig({
  testDir: "./e2e/production",
  testMatch: ["auth-smoke.spec.ts"],
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  forbidOnly: true,
  maxFailures: 1,
  workers: 1,
  retries: 0,
  preserveOutput: "never",
  reporter: [["list", { printSteps: false }]],
  outputDir: resolve(tmpdir(), "meptor-production-qa-results"),
  use: {
    baseURL: productionUrl,
    browserName: "chromium",
    channel: "msedge",
    headless: true,
    screenshot: "off",
    video: "off",
    trace: "off",
    actionTimeout: 15_000,
    navigationTimeout: 20_000,
  },
})
