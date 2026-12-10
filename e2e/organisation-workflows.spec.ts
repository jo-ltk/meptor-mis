import { expect, test } from "@playwright/test"

const SETUP_TOKEN = process.env.E2E_SETUP_TOKEN || "e2e-setup-token-not-secret"
const OWNER = {
  name: "E2E Owner",
  email: "e2e-org-owner@example.com",
  password: "E2E-owner-password-123",
}

test.describe("Multi-organisation onboarding, switching, and access", () => {
  test("unauthenticated users are redirected from protected organisation routes", async ({ page }) => {
    await page.goto("/dashboard/onboarding")
    await expect(page).toHaveURL(/\/login/)

    await page.goto("/dashboard/admin/organisation")
    await expect(page).toHaveURL(/\/login/)

    await page.goto("/dashboard/invitations/accept?token=invalid-token")
    await expect(page).toHaveURL(/\/login/)
  })

  test("authenticated user can create organisations, switch between them, manage settings, and create invitations", async ({ page }) => {
    test.setTimeout(300_000)
    // 1. Complete first-time setup if /setup is active; otherwise use the existing E2E Admin
    let creds = OWNER
    await page.goto("/setup")
    if (await page.locator("#token").isVisible().catch(() => false)) {
      await page.fill("#token", SETUP_TOKEN)
      await page.fill("#name", OWNER.name)
      await page.fill("#email", OWNER.email)
      await page.fill("#password", OWNER.password)
      await page.fill("#confirm", OWNER.password)
      await page.click("button[type=submit]")
      await expect(page.getByText("Administrator created")).toBeVisible()
    } else {
      creds = { name: "E2E Admin", email: "e2e-admin@example.com", password: "E2E-admin-password-123" }
    }

    // 2. Sign in on /login
    await page.goto("/login")
    if (page.url().includes("/login")) {
      await page.fill("#email", creds.email)
      await page.fill("#password", creds.password)
      await Promise.all([
        page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 60_000 }),
        page.click("button[type=submit]"),
      ])
    }

    // 3. Create first organisation via /onboarding
    await page.goto("/dashboard/onboarding")
    await page.locator("#org-name").fill("E2E Alpha Corp")
    await page.locator("#org-slug").fill("e2e-alpha-corp")
    await page.getByRole("button", { name: /create organisation/i }).click()
    await page.waitForURL("/", { timeout: 60_000 })

    // 4. Verify duplicate slug is rejected
    await page.goto("/dashboard/onboarding")
    await page.locator("#org-name").fill("Duplicate Alpha")
    await page.locator("#org-slug").fill("e2e-alpha-corp")
    await page.getByRole("button", { name: /create organisation/i }).click()
    await expect(page.getByText(/an organisation with this slug already exists/i)).toBeVisible()

    // 5. Create second organisation and verify switcher
    await page.locator("#org-name").fill("E2E Beta Ltd")
    await page.locator("#org-slug").fill("e2e-beta-ltd")
    await page.getByRole("button", { name: /create organisation/i }).click()
    await page.waitForURL("/", { timeout: 60_000 })

    const switcher = page.getByTestId("org-switcher-trigger")
    await expect(switcher).toBeVisible()
    await switcher.click()
    await expect(page.getByTestId("org-option-e2e-beta-ltd")).toBeVisible()
    await Promise.all([
      page.waitForNavigation({ timeout: 30_000 }).catch(() => {}),
      page.getByTestId("org-option-e2e-beta-ltd").click(),
    ])

    // 6. Verify unauthorised org switch is denied (403)
    const switchDeniedStatus = await page.evaluate(async () => {
      const res = await fetch("/api/organisations/switch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organisationId: "00000000-0000-4000-8000-000000000999" }),
      })
      return res.status
    })
    expect(switchDeniedStatus).toBe(403)

    // 7. Manage organisation settings & create invitation
    await page.goto("/dashboard/admin/organisation")
    await expect(page.locator("#settings-org-name")).toHaveValue(/^(E2E Alpha Corp|E2E Default Org|E2E Beta Ltd)$/)
    await page.locator("#invite-email").fill("new-member@example.com")
    await page.getByRole("button", { name: /send invite/i }).click()
    await expect(page.getByText("new-member@example.com")).toBeVisible()

    // 8. Verify invalid invitation token is rejected (404)
    const invalidInviteStatus = await page.evaluate(async () => {
      const res = await fetch("/api/organisations/invitations/accept", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: "nonexistent-token-123" }),
      })
      return res.status
    })
    expect(invalidInviteStatus).toBe(404)
  })
})
