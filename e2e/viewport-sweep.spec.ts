import { expect, test, type Page } from "@playwright/test"
import { signInAsFirstAdmin } from "./first-admin"

/**
 * Responsive sweep at the five widths the readiness audit asks for (375, 390, 768, 1366, 1920). For every important page:
 * it loads without a server error or uncaught browser error, the page itself never scrolls sideways (wide tables must
 * scroll inside their own container), a level-1 heading is visible, and navigation stays reachable (sidebar or its toggle).
 */
test.describe.configure({ mode: "serial" })

const VIEWPORTS = [
  { name: "mobile-375", width: 375, height: 812 },
  { name: "mobile-390", width: 390, height: 844 },
  { name: "tablet-768", width: 768, height: 1024 },
  { name: "desktop-1366", width: 1366, height: 768 },
  { name: "desktop-1920", width: 1920, height: 1080 },
] as const

const PAGES = [
  "/dashboard",
  "/dashboard/candidates",
  "/dashboard/employers",
  "/dashboard/leads",
  "/dashboard/hr-services",
  "/dashboard/imports",
  "/dashboard/weekly",
  "/dashboard/monthly",
  "/dashboard/reports",
  "/dashboard/business-development",
  "/dashboard/companies",
  "/dashboard/enquiries",
  "/dashboard/quotations",
  "/dashboard/work",
  "/dashboard/invoices",
  "/dashboard/payments",
  "/dashboard/admin/users",
]

async function pageOverflow(page: Page) {
  return page.evaluate(() => {
    const doc = document.documentElement
    if (doc.scrollWidth <= doc.clientWidth + 1) return null
    // Report the widest offenders so a failure points at the element to fix.
    const offenders = [...document.querySelectorAll("body *")]
      .map((el) => ({ el, r: el.getBoundingClientRect() }))
      .filter(({ el, r }) => r.right > doc.clientWidth + 1 && r.width > 0 && !el.closest("[data-slot=table-container], .overflow-x-auto, .overflow-auto, [data-radix-scroll-area-viewport]"))
      .slice(0, 5)
      .map(({ el, r }) => `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)} right=${Math.round(r.right)}`)
    return { scrollWidth: doc.scrollWidth, clientWidth: doc.clientWidth, offenders }
  })
}

test("login page fits every width", async ({ page }) => {
  for (const vp of VIEWPORTS) {
    await page.setViewportSize({ width: vp.width, height: vp.height })
    await page.goto("/login")
    await expect(page.locator("#email")).toBeVisible()
    expect(await pageOverflow(page), `/login @ ${vp.name}`).toBeNull()
  }
})

for (const vp of VIEWPORTS) {
  test(`important pages @ ${vp.name}`, async ({ page }) => {
    const errors: string[] = []
    page.on("pageerror", (e) => errors.push(e.message))
    await signInAsFirstAdmin(page)
    await page.setViewportSize({ width: vp.width, height: vp.height })
    const problems: string[] = []
    for (const path of PAGES) {
      const res = await page.goto(path, { waitUntil: "domcontentloaded" })
      if (!res || res.status() >= 500) { problems.push(`${path}: HTTP ${res?.status()}`); continue }
      await page.waitForLoadState("networkidle").catch(() => {})
      if (!(await page.getByRole("heading", { level: 1 }).first().isVisible().catch(() => false))) problems.push(`${path}: no visible h1`)
      const overflow = await pageOverflow(page)
      if (overflow) problems.push(`${path}: page scrolls sideways ${JSON.stringify(overflow)}`)
      const sidebarLinks = page.locator('[data-sidebar="sidebar"] a[href="/dashboard"]').first()
      const toggle = page.locator('[data-sidebar="trigger"]').first()
      if (!(await sidebarLinks.isVisible().catch(() => false)) && !(await toggle.isVisible().catch(() => false))) problems.push(`${path}: no navigation or navigation toggle visible`)
    }
    expect(problems, problems.join("\n")).toEqual([])
    expect(errors, errors.join("\n")).toEqual([])
  })
}
