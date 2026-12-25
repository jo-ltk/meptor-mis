import { expect, test } from "@playwright/test"
import { signInAsFirstAdmin, waitForHydration } from "./first-admin"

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
    // Independent of every other spec: unique names per run (a retry on the same server never collides), and the first
    // administrator is created or found by the shared helper instead of assuming another spec ran first.
    const run = Date.now().toString(36)
    const alpha = { name: `E2E Alpha ${run}`, slug: `e2e-alpha-${run}` }
    const beta = { name: `E2E Beta ${run}`, slug: `e2e-beta-${run}` }
    const invitee = `new-member-${run}@example.com`

    // 1. First administrator (setup if still open, after hydration), used only to create this test's own user.
    await signInAsFirstAdmin(page)
    const origin = new URL(page.url()).origin
    const owner = { name: `E2E Owner ${run}`, email: `e2e-owner-${run}@example.com`, password: "E2E-owner-password-123" }
    const made = await page.request.post("/api/auth/admin/create-user", { data: { ...owner, role: "admin" }, headers: { origin } })
    expect(made.ok(), await made.text()).toBeTruthy()
    await page.request.post("/api/auth/sign-out", { headers: { origin } })
    await page.context().clearCookies()

    // 2. Sign in as the new user; with no organisation, /dashboard sends them to onboarding by itself.
    await page.goto("/login")
    await waitForHydration(page, "#password")
    await page.fill("#email", owner.email)
    await page.fill("#password", owner.password)
    await page.click("button[type=submit]")
    await page.waitForURL((u) => u.pathname === "/dashboard/onboarding", { timeout: 90_000 })

    // 3. Create the first organisation through the onboarding form; the setup wizard then replaces the form.
    await waitForHydration(page, "#org-name")
    await page.locator("#org-name").fill(alpha.name)
    await page.locator("#org-slug").fill(alpha.slug)
    await page.getByRole("button", { name: /create organisation/i }).click()
    await expect(page.getByText(/Step 1 of 7/).first()).toBeVisible({ timeout: 60_000 })

    // 4–5. The onboarding form is only for users without an organisation, so further organisations go through the same
    // endpoint it posts to (the switcher's "Create organisation" path). A duplicate slug is refused; Beta is created.
    const duplicate = await page.request.post("/api/organisations", {
      data: { name: "Duplicate Alpha", slug: alpha.slug },
      headers: { origin },
    })
    expect(duplicate.status()).toBe(409)
    expect(((await duplicate.json()) as { error?: string }).error ?? "").toMatch(/slug already exists/i)
    const created = await page.request.post("/api/organisations", { data: beta, headers: { origin } })
    expect(created.status(), await created.text()).toBe(201)

    await page.goto("/dashboard")
    // Creating Beta made it the active organisation; switch back to Alpha in the user menu (a full reload follows).
    const userMenu = page.getByTestId("user-menu-trigger")
    await waitForHydration(page, '[data-testid="user-menu-trigger"]')
    // The sidebar can still be re-rendering from the stream when the first click lands; reopen until the menu shows.
    await expect(async () => {
      if (!(await page.getByTestId(`org-option-${beta.slug}`).isVisible())) await userMenu.click()
      await expect(page.getByTestId(`org-option-${beta.slug}`)).toBeVisible({ timeout: 3_000 })
    }).toPass({ timeout: 60_000 })
    await expect(page.getByTestId(`org-option-${beta.slug}`)).toHaveAttribute("aria-current", "true")
    await Promise.all([page.waitForEvent("load", { timeout: 60_000 }), page.getByTestId(`org-option-${alpha.slug}`).click()])
    await expect(async () => {
      if (!(await page.getByTestId(`org-option-${alpha.slug}`).isVisible())) await userMenu.click()
      await expect(page.getByTestId(`org-option-${alpha.slug}`)).toHaveAttribute("aria-current", "true", { timeout: 3_000 })
    }).toPass({ timeout: 60_000 })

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
    // The switch above made Alpha the active organisation: the overview tab names it.
    const overview = page.locator('section[aria-labelledby="organisation-overview-heading"]')
    await expect(overview).toContainText(alpha.name)
    await expect(overview).not.toContainText(beta.name)
    await waitForHydration(page, '[aria-label="Organisation sections"] [role="tab"]')
    await page.getByRole("tab", { name: "Invitations" }).click()
    await page.getByRole("button", { name: "Invite someone" }).click()
    const dialog = page.getByRole("dialog")
    await dialog.getByLabel("Email address").fill(invitee)
    await dialog.getByRole("button", { name: "Create invitation" }).click()
    await expect(dialog).toBeHidden({ timeout: 30_000 })
    await expect(page.getByRole("list", { name: "Invitations" }).getByText(invitee, { exact: true })).toBeVisible({ timeout: 30_000 })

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
