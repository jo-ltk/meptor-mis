import { expect, type Page } from "@playwright/test"

/**
 * The browser-test database has exactly one "first administrator", created once through /setup by whichever spec runs
 * first. Specs use different e-mails for it, so a spec that needs an administrator must not assume its own account
 * exists: it creates the canonical one if setup is still open, otherwise signs in as whichever known first admin exists.
 */
const SETUP_TOKEN = process.env.E2E_SETUP_TOKEN || "e2e-setup-token-not-secret"
export const FIRST_ADMIN = { name: "E2E Admin", email: "e2e-admin@example.com", password: "E2E-admin-password-123" }
/** Canonical first admin plus legacy per-spec first admins (see below). */
const KNOWN_FIRST_ADMINS = [
  FIRST_ADMIN,
  // Legacy per-spec first admins (before every spec used signInAsFirstAdmin). Kept so a database
  // created by an older spec still signs in instead of failing the whole shared-DB run.
  { name: "Dash Admin", email: "e2e-dash-admin@example.com", password: "E2E-dash-password-123" },
  { name: "Licence Admin", email: "e2e-licence-admin@example.com", password: "E2E-licence-password-123" },
  { name: "Mobile Admin", email: "e2e-mobile-admin@example.com", password: "E2E-mobile-password-123" },
  { name: "Modules Admin", email: "e2e-modules-admin@example.com", password: "E2E-modules-password-123" },
  { name: "Onboarding Admin", email: "e2e-onboarding-admin@example.com", password: "E2E-onboarding-password-123" },
  { name: "E2E Organisation Admin", email: "e2e-organisation-admin@example.com", password: "E2E-organisation-admin-password-123" },
  { name: "Team Admin", email: "e2e-team-admin@example.com", password: "E2E-team-password-123" },
  { name: "Client Admin", email: "client-admin@example.com", password: "E2E-admin-password-123" },
  { name: "E2E Owner", email: "e2e-org-owner@example.com", password: "E2E-owner-password-123" },
]

/** Resolves once React has hydrated the element (its props are attached), so typing and submitting go through the app's handlers. */
export async function waitForHydration(page: Page, selector: string) {
  await page.waitForFunction(
    (sel) => {
      const el = document.querySelector(sel)
      return !!el && Object.keys(el).some((k) => k.startsWith("__reactProps$"))
    },
    selector,
    { timeout: 120_000 },
  )
}

/** Signs the page's browser context in as the first administrator and returns the credentials used. */
export async function signInAsFirstAdmin(page: Page) {
  await page.goto("/setup")
  const setupOpen = await page
    .locator("#token")
    .isVisible()
    .catch(() => false)
  if (setupOpen) {
    await waitForHydration(page, "#token")
    await page.fill("#token", SETUP_TOKEN)
    await page.fill("#name", FIRST_ADMIN.name)
    await page.fill("#email", FIRST_ADMIN.email)
    await page.fill("#password", FIRST_ADMIN.password)
    await page.fill("#confirm", FIRST_ADMIN.password)
    await page.click("button[type=submit]")
    await expect(page.getByText("Administrator created")).toBeVisible({ timeout: 60_000 })
  }
  const origin = new URL(page.url()).origin
  for (const creds of setupOpen ? [FIRST_ADMIN] : KNOWN_FIRST_ADMINS) {
    // Better Auth's own sign-in endpoint; the session cookie lands in this page's browser context.
    const res = await page.request.post("/api/auth/sign-in/email", {
      data: { email: creds.email, password: creds.password },
      headers: { origin },
    })
    if (res.ok()) return creds
  }
  throw new Error("No first administrator could sign in: /setup is closed and none of the known first-admin accounts exists.")
}
