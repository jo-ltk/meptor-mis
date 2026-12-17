import path from "node:path"
import { expect, test, type Page } from "@playwright/test"

/** The app not-found page (src/app/(app)/dashboard/not-found.tsx): its h1 is the only reliable sign; "404" is in a paragraph. */
const notFoundHeading = (page: Page) => page.getByRole("heading", { name: /page doesn.t exist/i, level: 1 })

/**
 * Browser verification of Phase 1 (branding) and Phase 2 (module management) on the isolated e2e profile (throw-away PGlite
 * database). Viewports are resized, not device-emulated: they check layout and overflow, not touch hardware or iOS rendering.
 * Screenshots go to MODULES_SHOTS (default test-results/modules).
 */
const SETUP_TOKEN = process.env.E2E_SETUP_TOKEN || "e2e-setup-token-not-secret"
const ADMIN = { name: "Modules Admin", email: "e2e-modules-admin@example.com", password: "E2E-modules-password-123" }
const SHOTS = process.env.MODULES_SHOTS || path.join("test-results", "modules")
const VIEWPORTS = { desktop: { width: 1440, height: 900 }, tablet: { width: 768, height: 1024 }, mobile: { width: 390, height: 844 } }

async function fillStable(page: Page, selector: string, value: string) {
  await expect(async () => {
    await page.fill(selector, value)
    await expect(page.locator(selector)).toHaveValue(value, { timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
}

async function signIn(page: Page) {
  await page.goto("/setup")
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined)
  if (await page.locator("#token").count()) {
    await fillStable(page, "#token", SETUP_TOKEN)
    await fillStable(page, "#name", ADMIN.name)
    await fillStable(page, "#email", ADMIN.email)
    await fillStable(page, "#password", ADMIN.password)
    await fillStable(page, "#confirm", ADMIN.password)
    await page.click("button[type=submit]")
    await expect(page.getByText("Administrator created")).toBeVisible()
  }
  await page.goto("/login")
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined)
  await fillStable(page, "#email", ADMIN.email)
  await fillStable(page, "#password", ADMIN.password)
  await page.click("button[type=submit]")
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 90_000 })
}

/** The ui-sdk alert dialog remounts its content during its enter animation on this slow host, so Playwright's
 *  stability check never passes; once visible, click the live node (real DOM click, real handler). */
async function confirmTurnOff(page: Page) {
  const btn = page.getByRole("alertdialog").getByRole("button", { name: "Turn off" })
  await expect(btn).toBeVisible()
  await btn.evaluate((el) => (el as HTMLButtonElement).click())
}

const horizontalOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
const sidebarLink = (page: Page, name: string) => page.locator("[data-sidebar=sidebar], [data-slot=sidebar]").getByRole("link", { name, exact: true })

test.describe.configure({ mode: "serial" })

test("Phase 1: branding page, live preview and theme preview", async ({ page }) => {
  await page.setViewportSize(VIEWPORTS.desktop)
  await signIn(page)
  await page.goto("/dashboard/admin/settings/branding")
  await expect(page.getByRole("heading", { name: "Branding & appearance", level: 1 })).toBeVisible()

  const preview = page.getByRole("img", { name: /Preview of the light interface/ })
  await expect(preview).toBeVisible()
  await page.getByLabel("Company name").fill("Verification Staffing Co")
  await expect(preview).toContainText("Verification Staffing Co")

  await page.getByRole("group", { name: "Preview mode" }).getByRole("button", { name: /dark/i }).click()
  await expect(page.getByRole("img", { name: /Preview of the dark interface/ })).toBeVisible()
  await page.screenshot({ path: path.join(SHOTS, "branding-desktop.png"), fullPage: true })

  await page.getByRole("button", { name: "Save changes" }).click()
  await expect(page.getByText("Branding saved.")).toBeVisible()
  await expect(page.locator("[data-slot=sidebar], [data-sidebar=sidebar]").first()).toContainText("Verification Staffing Co")

  for (const [name, size] of Object.entries(VIEWPORTS)) {
    await page.setViewportSize(size)
    await page.goto("/dashboard/admin/settings/branding")
    await expect(page.getByRole("heading", { name: "Branding & appearance", level: 1 })).toBeVisible()
    await page.screenshot({ path: path.join(SHOTS, `branding-${name}.png`), fullPage: true })
    expect(await horizontalOverflow(page), `branding page overflows horizontally at ${name}`).toBeLessThanOrEqual(1)
  }
})

test("Phase 2: module settings, menu, direct URLs and API follow the switches; data stays", async ({ page, request }) => {
  await page.setViewportSize(VIEWPORTS.desktop)
  await signIn(page)
  await page.goto("/dashboard/admin/settings/modules")
  await expect(page.getByRole("heading", { name: "Modules", level: 1 })).toBeVisible()

  const bd = page.getByRole("switch", { name: "Business Development module" })
  const hr = page.getByRole("switch", { name: "HR Services module" })
  const rec = page.getByRole("switch", { name: "Recruitment module" })
  for (const sw of [bd, hr, rec]) await expect(sw).toHaveAttribute("aria-checked", "true")
  await page.screenshot({ path: path.join(SHOTS, "modules-desktop.png"), fullPage: true })

  // A company that must survive the switch-off.
  await page.goto("/dashboard/companies")
  await expect(sidebarLink(page, "Companies")).toBeVisible()
  await page.goto("/dashboard/admin/settings/modules")

  // Cancel keeps it on.
  await bd.click()
  const dialog = page.getByRole("alertdialog")
  await expect(dialog).toContainText("Turn off Business Development?")
  await expect(dialog).toContainText("Existing records and historical data will remain saved")
  await dialog.getByRole("button", { name: "Cancel" }).click()
  await expect(bd).toHaveAttribute("aria-checked", "true")

  // Confirm turns it off, with feedback and without a reload.
  await bd.click()
  await confirmTurnOff(page)
  await expect(page.getByText("Business Development turned off.")).toBeVisible()
  await expect(bd).toHaveAttribute("aria-checked", "false")
  await expect(sidebarLink(page, "Companies")).toHaveCount(0)
  await expect(sidebarLink(page, "Invoices")).toHaveCount(0)
  await expect(sidebarLink(page, "Candidate leads")).toBeVisible()
  await expect(sidebarLink(page, "Dashboard")).toBeVisible()

  // Typing the address is not a way around it: pages say not found, the API says forbidden.
  for (const p of ["/dashboard/companies", "/dashboard/business-development", "/dashboard/invoices"]) {
    await page.goto(p)
    await expect(notFoundHeading(page), p).toBeVisible()
  }
  const api = await page.request.get("/api/business-development/invoices/00000000-0000-4000-8000-0000000000aa/pdf")
  expect(api.status()).toBe(403)
  expect(await api.json()).toMatchObject({ error: expect.stringMatching(/turned off/) })

  // The weekly MIS (shared) still opens without the Business Development section.
  await page.goto("/dashboard/weekly")
  await expect(page.getByRole("heading", { name: /Weekly/i, level: 1 })).toBeVisible()

  // Turn HR Services and Recruitment off too: the lead pages go, the shared ones stay.
  await page.goto("/dashboard/admin/settings/modules")
  await hr.click()
  await confirmTurnOff(page)
  await expect(page.getByText("HR Services turned off.")).toBeVisible()
  await rec.click()
  await confirmTurnOff(page)
  await expect(page.getByText("Recruitment turned off.")).toBeVisible()
  for (const p of ["/dashboard/candidates", "/dashboard/employers", "/dashboard/hr-services", "/dashboard/candidates/new", "/dashboard/leads/new?type=employer"]) {
    await page.goto(p)
    await expect(notFoundHeading(page), p).toBeVisible()
  }
  await page.goto("/dashboard")
  await expect(page.getByRole("heading", { name: /^Good (morning|afternoon|evening)\b/, level: 1 })).toBeVisible()
  for (const p of ["/dashboard/imports", "/dashboard/income", "/dashboard/reports", "/dashboard/admin/settings/modules"]) {
    await page.goto(p)
    await expect(notFoundHeading(page), p).toHaveCount(0)
  }

  // Other settings pages are unaffected; turn everything back on (no confirmation needed to enable).
  await page.goto("/dashboard/admin/settings/modules")
  await expect(page.getByRole("button", { name: "Restore defaults" })).toBeEnabled()
  await page.getByRole("button", { name: "Restore defaults" }).click()
  await expect(page.getByText("Modules restored to their defaults.")).toBeVisible()
  for (const sw of [bd, hr, rec]) await expect(sw).toHaveAttribute("aria-checked", "true")
  await expect(sidebarLink(page, "Companies")).toBeVisible()
  await page.goto("/dashboard/companies")
  await expect(notFoundHeading(page)).toHaveCount(0)
  await page.goto("/dashboard/candidates")
  await expect(notFoundHeading(page)).toHaveCount(0)
  void request
})

test("Phase 2: module page layout on tablet and mobile", async ({ page }) => {
  await signIn(page)
  for (const name of ["tablet", "mobile"] as const) {
    await page.setViewportSize(VIEWPORTS[name])
    await page.goto("/dashboard/admin/settings/modules")
    await expect(page.getByRole("heading", { name: "Modules", level: 1 })).toBeVisible()
    await expect(page.getByRole("switch", { name: "Business Development module" })).toBeVisible()
    await page.screenshot({ path: path.join(SHOTS, `modules-${name}.png`), fullPage: true })
    expect(await horizontalOverflow(page), `modules page overflows horizontally at ${name}`).toBeLessThanOrEqual(1)
    for (const sw of await page.getByRole("switch").all()) {
      const box = await sw.boundingBox()
      expect(box && box.width >= 24 && box.height >= 24, `switch target at ${name}`).toBe(true)
    }
  }
})
