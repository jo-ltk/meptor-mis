import { expect, test } from "@playwright/test"
import { signInAsFirstAdmin } from "./first-admin"

// Run with: pnpm exec playwright test --config playwright.client.config.ts  (server started with MEPTOR_CLIENT_PROFILE=recruitment)
test.describe.configure({ mode: "serial" })
test("recruitment profile: focused navigation, client pages render, hidden modules are refused", async ({ page }) => {
  await signInAsFirstAdmin(page)
  await page.goto("/")

  const nav = page.getByRole("navigation").first()
  for (const t of [
    "Dashboard",
    "Candidate Leads",
    "Employer Leads",
    "Other HR Services",
    "Income Generation",
    "Weekly MIS",
    "Monthly MIS",
    "Meta Ads",
    "Google Ads",
    "Excel Imports",
    "User management",
  ])
    await expect(page.getByRole("link", { name: t, exact: true }).first()).toBeVisible()
  for (const t of ["Quotations", "Work orders", "Invoices", "Payments", "BD dashboard", "Companies", "Enquiries", "Follow-ups"])
    await expect(page.getByRole("link", { name: t, exact: true })).toHaveCount(0)
  void nav

  for (const [path, heading] of [
    ["/", "Dashboard"],
    ["/dashboard/candidates", "Candidates"],
    ["/dashboard/employers", "Employers"],
    ["/dashboard/hr-services", "Other HR services"],
    ["/dashboard/income", "Income Generation"],
    ["/dashboard/weekly", "Weekly MIS"],
    ["/dashboard/monthly", "Monthly MIS"],
    ["/dashboard/imports", "Excel imports"],
    ["/dashboard/meta-ads", "Meta Ads"],
    ["/dashboard/google-ads", "Google Ads"],
  ] as const) {
    const r = await page.goto(path)
    expect(r?.status(), path).toBeLessThan(400)
    await expect(page.getByRole("heading", { name: heading }).first(), path).toBeVisible()
  }
  await page.goto("/dashboard/leads/new?type=hr_service")
  await expect(page.getByLabel("Consultation status")).toBeVisible()
  await expect(page.getByLabel("Commercial details")).toBeVisible()
  await page.goto("/dashboard/leads/new?type=employer")
  await page.getByText("More details").click()
  await expect(page.getByLabel("Recruitment status")).toBeVisible()
  await expect(page.getByLabel("Placement status")).toBeVisible()

  for (const hidden of [
    "/dashboard/quotations",
    "/dashboard/invoices",
    "/dashboard/payments",
    "/dashboard/business-development",
    "/dashboard/companies",
  ]) {
    await page.goto(hidden)
    await expect(page).toHaveURL(/\/\?denied=1/)
  }
  expect((await page.request.get("/api/exports/bd-balances")).status()).toBe(404)
})
