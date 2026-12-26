import { expect, test, type Page } from "@playwright/test"
import { newCompany } from "../bd-steps"

const BASE = process.env.E2E_BASE_URL || "http://localhost:3002"
const PASS = process.env.E2E_AUDIT_PASSWORD ?? ""
const ADMIN = { email: "audit2-admin@meptor.local", password: PASS }
const VIEWER = { email: "audit2-viewer@meptor.local", password: PASS }
const EMPLOYEE = { email: "audit2-employee@meptor.local", password: PASS }

async function login(page: Page, who: { email: string; password: string }) {
  await page.goto(`${BASE}/login`)
  await page.fill("#email", who.email)
  await page.fill("#password", who.password)
  await page.click("button[type=submit]")
  await page.waitForURL((u) => !u.pathname.startsWith("/login"))
}

test.skip(!PASS, "Set E2E_AUDIT_PASSWORD to the throwaway audit2-* users password")

test.describe("API Actions via UI", () => {
  test("Admin: Viewer and Employee are denied /admin/users, /admin/settings, /admin/backups", async ({ page }) => {
    for (const user of [VIEWER, EMPLOYEE]) {
      await login(page, user)
      for (const route of ["/dashboard/admin/users", "/dashboard/admin/settings", "/dashboard/admin/backups"]) {
        await page.goto(`${BASE}${route}`)
        await expect(page).not.toHaveURL(new RegExp(`${route}$`))
      }
      await page.context().clearCookies()
    }
  })

  test("BD Money: Admin creates company; Viewer cannot", async ({ page }) => {
    await login(page, VIEWER)
    await page.goto(`${BASE}/companies`)
    // New company is the only entry of that menu.
    await expect(page.getByRole("button", { name: "More actions" })).toHaveCount(0)
    await page.context().clearCookies()

    await login(page, ADMIN)
    const coName = `E2E_Audit_Co_${Date.now()}`
    await newCompany(page, coName)
    await expect(page.getByText(coName).first()).toBeVisible({ timeout: 10000 })
  })

  test("Imports: Viewer is denied /imports; Admin can view", async ({ page }) => {
    await login(page, VIEWER)
    await page.goto(`${BASE}/imports`)
    await expect(page).not.toHaveURL(/\/imports$/)
    await page.context().clearCookies()

    await login(page, ADMIN)
    await page.goto(`${BASE}/imports`)
    await expect(page).toHaveURL(/\/imports$/)
  })

  test("Leads: Viewer is denied /leads/new; Admin can view", async ({ page }) => {
    await login(page, VIEWER)
    await page.goto(`${BASE}/leads/new`)
    await expect(page).not.toHaveURL(/\/leads\/new$/)
    await page.context().clearCookies()

    await login(page, ADMIN)
    await page.goto(`${BASE}/leads/new`)
    await expect(page).toHaveURL(/\/leads\/new$/)
  })
})
