import { expect, test } from "@playwright/test"

test.describe("Multi-organisation onboarding, switching, and access", () => {
  test("unauthenticated users are redirected from protected organisation routes", async ({ page }) => {
    await page.goto("/onboarding")
    await expect(page).toHaveURL(/\/login/)

    await page.goto("/admin/organisation")
    await expect(page).toHaveURL(/\/login/)

    await page.goto("/invitations/accept?token=invalid-token")
    await expect(page).toHaveURL(/\/login/)
  })

  test("authenticated user can create organisations, switch between them, manage settings, and create invitations", async ({ page }) => {
    // 1. Complete first-time setup if on /setup, otherwise sign in
    await page.goto("/setup")
    if (page.url().includes("/setup")) {
      const tokenField = page.locator("#token")
      if (await tokenField.isVisible().catch(() => false)) {
        await tokenField.fill(process.env.SETUP_TOKEN || "meptor-e2e-setup-token")
      }
      await page.locator("#name").fill("E2E Owner")
      await page.locator("#email").fill("e2e-owner@meptor.test")
      await page.locator("#password").fill("MeptorE2E!Pass123")
      await page.locator("#confirm").fill("MeptorE2E!Pass123")
      await page.getByRole("button", { name: /create administrator|finish setup|create account/i }).click()
      await page.waitForURL((url) => !url.pathname.includes("/setup"), { timeout: 30_000 })
    }

    if (page.url().includes("/login")) {
      await page.getByLabel(/email/i).fill("e2e-owner@meptor.test")
      await page.getByLabel(/password/i).fill("MeptorE2E!Pass123")
      await page.getByRole("button", { name: /sign in/i }).click()
      await page.waitForURL((url) => !url.pathname.includes("/login"), { timeout: 30_000 })
    }

    // 2. Create first organisation via /onboarding
    await page.goto("/onboarding")
    await page.locator("#org-name").fill("E2E Alpha Corp")
    await page.locator("#org-slug").fill("e2e-alpha-corp")
    await page.getByRole("button", { name: /create organisation/i }).click()
    await page.waitForURL("/", { timeout: 30_000 })

    // 3. Verify duplicate slug is rejected
    await page.goto("/onboarding")
    await page.locator("#org-name").fill("Duplicate Alpha")
    await page.locator("#org-slug").fill("e2e-alpha-corp")
    await page.getByRole("button", { name: /create organisation/i }).click()
    await expect(page.getByRole("alert")).toContainText(/already exists/i)

    // 4. Create second organisation and verify switcher
    await page.locator("#org-name").fill("E2E Beta Ltd")
    await page.locator("#org-slug").fill("e2e-beta-ltd")
    await page.getByRole("button", { name: /create organisation/i }).click()
    await page.waitForURL("/", { timeout: 30_000 })

    const switcher = page.getByTestId("org-switcher-trigger")
    await expect(switcher).toContainText("E2E Beta Ltd")
    await switcher.click()
    await page.getByTestId("org-option-e2e-alpha-corp").click()
    await expect(page.getByTestId("org-switcher-trigger")).toContainText("E2E Alpha Corp")

    // 5. Manage organisation settings & create invitation
    await page.goto("/admin/organisation")
    await expect(page.locator("#settings-org-name")).toHaveValue("E2E Alpha Corp")
    await page.locator("#invite-email").fill("new-member@meptor.test")
    await page.getByRole("button", { name: /send invite/i }).click()
    await expect(page.getByText("new-member@meptor.test")).toBeVisible()
  })
})
