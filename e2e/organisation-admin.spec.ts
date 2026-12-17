import { expect, test } from "@playwright/test"

declare global {
  interface Window {
    __organisationFetchCalls: string[]
  }
}

const ADMIN = {
  name: "E2E Organisation Admin",
  email: "e2e-organisation-admin@example.com",
  password: "E2E-organisation-admin-password-123",
}

test("admin opens Organisation, switches tabs, and opens the invitation dialog", async ({ page }) => {
  await page.addInitScript(() => {
    window.__organisationFetchCalls = []
    const originalFetch = window.fetch.bind(window)
    window.fetch = (...args) => {
      window.__organisationFetchCalls.push(String(args[0]))
      return originalFetch(...args)
    }
  })

  await page.goto("/setup")
  if (await page.locator("#token").isVisible().catch(() => false)) {
    await page.fill("#token", process.env.E2E_SETUP_TOKEN || "e2e-setup-token-not-secret")
    await page.fill("#name", ADMIN.name)
    await page.fill("#email", ADMIN.email)
    await page.fill("#password", ADMIN.password)
    await page.fill("#confirm", ADMIN.password)
    await page.click("button[type=submit]")
    await expect(page.getByText("Administrator created")).toBeVisible()
  }

  await page.goto("/login")
  if (page.url().includes("/login")) {
    await page.fill("#email", ADMIN.email)
    await page.fill("#password", ADMIN.password)
    await Promise.all([
      page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 60_000 }),
      page.click("button[type=submit]"),
    ])
  }

  // The first administrator already belongs to the default organisation (onboarding then redirects); create one only if asked.
  await page.goto("/dashboard/onboarding")
  if (await page.locator("#org-name").isVisible().catch(() => false)) {
    await page.locator("#org-name").fill("E2E Organisation Admin Corp")
    await page.locator("#org-slug").fill("e2e-organisation-admin-corp")
    await page.getByRole("button", { name: /create organisation/i }).click()
    await page.waitForURL("/", { timeout: 60_000 })
  }
  // The onboarding page redirects to /dashboard; that in-flight navigation can interrupt this goto.
  await expect(async () => { await page.goto("/dashboard") }).toPass({ timeout: 60_000 })

  await page.getByRole("link", { name: "Organisation" }).click()
  await expect(page.getByRole("heading", { name: "Organisation", level: 1 })).toBeVisible()

  await page.getByRole("tab", { name: "Members" }).click()
  await expect(page.getByRole("heading", { name: "Members", level: 2 })).toBeVisible()
  await page.getByRole("tab", { name: "Invitations" }).click()
  await expect(page.getByRole("heading", { name: "Invitations", level: 2 })).toBeVisible()
  await page.getByRole("button", { name: "Invite someone" }).click()
  await expect(page.getByRole("dialog", { name: "Invite someone" })).toBeVisible()
  await expect(page.getByLabel("Email address")).toBeVisible()

  await page.getByRole("button", { name: "Cancel" }).click()
  // Billing is not offered in this release: neither tab is shown, and a direct ?tab= link falls back to the overview.
  await expect(page.getByRole("tab", { name: "Plan and billing" })).toHaveCount(0)
  await expect(page.getByRole("tab", { name: "Payments (Razorpay)" })).toHaveCount(0)
  await page.goto("/dashboard/admin/organisation?tab=payments")
  await expect(page.getByRole("heading", { name: "Organisation overview" })).toBeVisible()
  await expect(page.getByText("Coming soon")).toHaveCount(0)
})
