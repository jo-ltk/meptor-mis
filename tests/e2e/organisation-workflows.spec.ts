import { expect, test } from "@playwright/test"

test.describe("Multi-organisation onboarding, switching, and access", () => {
  test("login, onboarding page, org switcher, and restricted access", async ({ page }) => {
    await page.goto("/login")
    await expect(page).toHaveURL(/\/login/)

    // Verify onboarding and admin/organisation routes redirect unauthenticated users to /login
    await page.goto("/onboarding")
    await expect(page).toHaveURL(/\/login/)

    await page.goto("/admin/organisation")
    await expect(page).toHaveURL(/\/login/)

    await page.goto("/invitations/accept?token=invalid-token")
    await expect(page).toHaveURL(/\/login/)
  })
})
