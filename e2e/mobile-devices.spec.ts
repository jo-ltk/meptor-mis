import { expect, test, type Page } from "@playwright/test"

/**
 * Device-class pass (playwright.mobile.config.ts): Mobile Safari (iPhone), Android, tablet and desktop emulation.
 * Findings are collected per page and asserted together, so one run lists every problem.
 */
const SETUP_TOKEN = process.env.E2E_SETUP_TOKEN || "e2e-setup-token-not-secret"
const ADMIN = { email: "e2e-mobile-admin@example.com", password: "E2E-mobile-password-123" }
const PAGES = ["/", "/dashboard/candidates", "/dashboard/business-development", "/dashboard/companies", "/dashboard/enquiries", "/dashboard/quotations", "/dashboard/work", "/dashboard/invoices", "/dashboard/payments/new", "/dashboard/imports", "/dashboard/reports", "/dashboard/admin/settings", "/dashboard/admin/users", "/dashboard/account/security"]

/** Controlled inputs are reset when React hydrates after Playwright has already typed, so retry until the value sticks. */
async function fillStable(page: Page, selector: string, value: string) {
  await expect(async () => {
    await page.fill(selector, value)
    await expect(page.locator(selector)).toHaveValue(value, { timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
}

async function ensureSignedIn(page: Page) {
  await page.goto("/setup")
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined)
  if (await page.locator("#token").count()) {
    await fillStable(page, "#token", SETUP_TOKEN)
    await fillStable(page, "#name", "Mobile Admin")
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

/** Interactive controls smaller than 24x24 CSS px (WCAG 2.2 AA 2.5.8). Inline links inside running text are exempt by the standard. */
async function smallTargets(page: Page) {
  return page.evaluate(() => {
    const out: string[] = []
    const sel = "button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=tab], [role=menuitem], [role=checkbox], [role=switch]"
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(sel))) {
      const r = el.getBoundingClientRect()
      const style = getComputedStyle(el)
      if (r.width === 0 || r.height === 0 || style.visibility === "hidden" || style.display === "none" || el.closest("[aria-hidden=true], [hidden], .sr-only")) continue
      if (r.right < 0 || r.bottom < 0) continue
      if (el.matches("a") && el.closest("p, li, td, dd") && style.display === "inline") continue
      if (el.closest("label")) continue // the whole label is the tap target
      if (el.classList.contains("sr-only") || (style.position === "absolute" && r.width <= 1)) continue
      let w = r.width
      let h = r.height
      const after = getComputedStyle(el, "::after")
      if (after.position === "absolute" && after.content !== "none") { w = Math.max(w, parseFloat(after.width) || 0); h = Math.max(h, parseFloat(after.height) || 0) }
      if (w < 24 || h < 24) out.push(`${el.tagName.toLowerCase()}[${(el.getAttribute("aria-label") || el.textContent || el.getAttribute("name") || "").trim().slice(0, 30)}] ${Math.round(w)}x${Math.round(h)}`)
    }
    return out
  })
}

/** Text fields under 16px make iOS Safari zoom the page when focused. */
async function zoomingInputs(page: Page) {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLElement>("input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file]), select, textarea"))
      .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden" && parseFloat(getComputedStyle(el).fontSize) < 16 })
      .map((el) => `${el.tagName.toLowerCase()}[${el.getAttribute("aria-label") || el.getAttribute("name") || el.id || el.getAttribute("placeholder") || ""}] ${getComputedStyle(el).fontSize}`),
  )
}

let shared: Page
test.describe.configure({ mode: "serial" })
test.beforeAll(async ({ browser }) => {
  const u = test.info().project.use
  const ctx = await browser.newContext({ baseURL: u.baseURL, viewport: u.viewport, userAgent: u.userAgent, deviceScaleFactor: u.deviceScaleFactor, isMobile: u.isMobile, hasTouch: u.hasTouch })
  shared = await ctx.newPage()
  await ensureSignedIn(shared)
})
test.afterAll(async () => { await shared?.context().close() })

test("layout, target size and iOS input zoom on the main pages", async ({}, testInfo) => {
  const page = shared
  test.setTimeout(900_000)
  const touch = testInfo.project.name !== "desktop"
  const ios = testInfo.project.name === "iphone-safari" || testInfo.project.name === "tablet-safari"
  const findings: string[] = []
  for (const route of PAGES) {
    await page.goto(route, { waitUntil: "domcontentloaded", timeout: 60_000 })
    await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined)
    if (/Internal Server Error|Application error/.test(await page.locator("body").innerText())) findings.push(`${route}: error page`)
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    if (overflow > 1) findings.push(`${route}: horizontal overflow ${overflow}px`)
    if (touch) for (const t of await smallTargets(page)) findings.push(`${route}: target <24px ${t}`)
    if (ios) for (const t of await zoomingInputs(page)) findings.push(`${route}: iOS zoom input ${t}`)
  }
  console.log(`[mobile:${testInfo.project.name}] findings=${findings.length}\n${findings.join("\n")}`)
  expect(findings, findings.join("\n")).toEqual([])
})

test("dialog fits the screen and the primary navigation is reachable", async ({}, testInfo) => {
  const page = shared
  await page.goto("/dashboard/admin/users")
  await page.getByRole("button", { name: "Add user" }).click()
  const dialog = page.getByRole("dialog")
  await expect(dialog).toBeVisible()
  const box = await dialog.boundingBox()
  const vp = page.viewportSize()!
  expect(box!.width, "dialog wider than the screen").toBeLessThanOrEqual(vp.width + 1)
  expect(box!.x, "dialog starts off-screen").toBeGreaterThanOrEqual(-1)
  // Everything inside must be reachable: either the dialog fits or it scrolls.
  const scrollable = await dialog.evaluate((el) => el.scrollHeight <= el.clientHeight + 1 || getComputedStyle(el).overflowY !== "visible" || !!el.querySelector("[class*=overflow]"))
  expect(scrollable, "dialog content cut off without scrolling").toBeTruthy()
  await page.keyboard.press("Escape")
  await expect(dialog).toBeHidden()
  // Navigation: a link to a main module must be reachable from the home page on every device class.
  await page.goto("/dashboard")
  const nav = page.getByRole("link", { name: /^Enquiries$/ }).first()
  if (!(await nav.isVisible())) {
    const toggle = page.getByRole("button", { name: /menu|navigation|sidebar/i }).first()
    await expect(toggle, `${testInfo.project.name}: no way to open the navigation`).toBeVisible()
    await toggle.click()
  }
  await expect(page.getByRole("link", { name: /^Enquiries$/ }).first()).toBeVisible()
})
