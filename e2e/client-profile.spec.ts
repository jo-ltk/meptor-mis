import { expect, test, type Page } from "@playwright/test"

// Run with: pnpm exec playwright test --config playwright.client.config.ts  (server started with MEPTOR_CLIENT_PROFILE=recruitment)
test.describe.configure({ mode: "serial" })
const ADMIN = { email: "client-admin@example.com", password: "E2E-admin-password-123" }

async function login(page: Page) {
  await page.goto("/login")
  await page.fill("#email", ADMIN.email)
  await page.fill("#password", ADMIN.password)
  await page.click("button[type=submit]")
  await page.waitForURL((u) => !u.pathname.startsWith("/login"))
}

test("recruitment profile: focused navigation, client pages render, hidden modules are refused", async ({ page }) => {
  await page.goto("/setup")
  await page.fill("#token", "e2e-setup-token-not-secret")
  await page.fill("#name", "Client Admin")
  await page.fill("#email", ADMIN.email)
  await page.fill("#password", ADMIN.password)
  await page.fill("#confirm", ADMIN.password)
  await page.click("button[type=submit]")
  await expect(page.getByText("Administrator created")).toBeVisible()
  await login(page)

  const nav = page.getByRole("navigation").first()
  for (const t of ["Dashboard", "Candidate Leads", "Employer Leads", "Other HR Services", "Income Generation", "Weekly MIS", "Monthly MIS", "Meta Ads", "Google Ads", "Excel Imports", "User management"]) await expect(page.getByRole("link", { name: t, exact: true }).first()).toBeVisible()
  for (const t of ["Quotations", "Work orders", "Invoices", "Payments", "BD dashboard", "Companies", "Enquiries", "Follow-ups"]) await expect(page.getByRole("link", { name: t, exact: true })).toHaveCount(0)
  void nav

  for (const [path, heading] of [["/", "Dashboard"], ["/candidates", "Candidate leads"], ["/employers", "Employer leads"], ["/hr-services", "Other HR services"], ["/income", "Income Generation"], ["/weekly", "Weekly MIS"], ["/monthly", "Monthly MIS"], ["/imports", "Excel imports"], ["/meta-ads", "Meta Ads"], ["/google-ads", "Google Ads"]] as const) {
    const r = await page.goto(path)
    expect(r?.status(), path).toBeLessThan(400)
    await expect(page.getByRole("heading", { name: heading }).first(), path).toBeVisible()
  }
  await page.goto("/leads/new?type=hr_service")
  await expect(page.getByLabel("Consultation status")).toBeVisible()
  await expect(page.getByLabel("Commercial details")).toBeVisible()
  await page.goto("/leads/new?type=employer")
  await expect(page.getByLabel("Recruitment status")).toBeVisible()
  await expect(page.getByLabel("Placement status")).toBeVisible()

  for (const hidden of ["/quotations", "/invoices", "/payments", "/business-development", "/companies"]) {
    await page.goto(hidden)
    await expect(page).toHaveURL(/\/\?denied=1/)
  }
  expect((await page.request.get("/api/exports/bd-balances")).status()).toBe(404)
})
