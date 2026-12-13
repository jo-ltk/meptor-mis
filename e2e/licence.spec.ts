import path from "node:path"
import { expect, test, type Page } from "@playwright/test"
import { signLicenceToken } from "../src/lib/licence/token"
import { TEST_PRIVATE_KEY } from "./licence-test-key"

/**
 * Browser verification of Phase 6 (licence page, activation, platform licence administration) on the isolated e2e profile.
 * Licence enforcement is off there, so this covers the pages and the activation / status flow, not the read-only restrictions
 * (those are covered by tests/licence-service.test.ts). Viewports are resized, not device-emulated.
 */
const SETUP_TOKEN = process.env.E2E_SETUP_TOKEN || "e2e-setup-token-not-secret"
const ADMIN = { name: "Licence Admin", email: "e2e-licence-admin@example.com", password: "E2E-licence-password-123" }
const SHOTS = process.env.LICENCE_SHOTS || path.join("test-results", "licence")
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

const horizontalOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

test.describe.configure({ mode: "serial" })

test("Licence page: shows the organisation, rejects a bad key, activates a valid one, platform admin suspends it", async ({ page }) => {
  await page.setViewportSize(VIEWPORTS.desktop)
  await signIn(page)
  await page.goto("/dashboard/admin/settings/licence")
  await expect(page.getByRole("heading", { name: "Licence", level: 1 })).toBeVisible()
  await expect(page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Licence" })).toBeVisible()
  await expect(page.getByText("No licence yet")).toBeVisible()
  const orgId = (await page.getByText(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/).first().innerText()).trim()

  // A forged key is refused with a generic message.
  await page.locator("#licence-token").fill("MEPLIC1.eyJmb3JnZWQiOnRydWV9.AAAAAAAAAAAAAAAAAAAAAAAA")
  await page.getByRole("button", { name: "Activate", exact: true }).click()
  await expect(page.locator("p[role=alert]")).toContainText("not valid")
  // A key for another organisation is refused too.
  const now = Math.floor(Date.now() / 1000)
  const base = { v: 1 as const, ref: "MEP-E2E1-TEST-0001", customer: "Licence Test Ltd", edition: "professional" as const, features: null, maxUsers: null, issuedAt: now - 60, expiresAt: null }
  await page.locator("#licence-token").fill(signLicenceToken({ ...base, org: "00000000-0000-4000-8000-000000000001" }, TEST_PRIVATE_KEY))
  await page.getByRole("button", { name: "Activate", exact: true }).click()
  await expect(page.locator("p[role=alert]")).toContainText("not valid for this organisation")

  // The right key activates it, and the page never shows the key back.
  const good = signLicenceToken({ ...base, ref: "MEP-E2E1-TEST-0002", org: orgId }, TEST_PRIVATE_KEY)
  await page.locator("#licence-token").fill(good)
  await page.getByRole("button", { name: "Activate", exact: true }).click()
  await expect(page.getByTestId("licence-status")).toHaveText("Active")
  await expect(page.getByText("MEP-E2E1-TEST-0002")).toBeVisible()
  await expect(page.getByText("Professional edition")).toBeVisible()
  expect(await page.content()).not.toContain(good.split(".")[2])
  await expect(page.getByText("Licence history")).toBeVisible()
  await page.screenshot({ path: path.join(SHOTS, "licence-active-desktop.png"), fullPage: true })

  // Platform administrator view.
  await page.goto("/dashboard/admin/platform/licences")
  await expect(page.getByRole("heading", { name: "Licences", level: 1 })).toBeVisible()
  const row = page.getByRole("row", { name: /MEP-E2E1-TEST-0002/ })
  await expect(row).toBeVisible()
  await row.getByRole("button", { name: "Manage" }).click()
  const dialog = page.getByRole("dialog")
  await dialog.getByLabel("Reason").fill("Payment not received")
  await dialog.getByRole("button", { name: "Suspend" }).click()
  await expect(page.getByRole("row", { name: /MEP-E2E1-TEST-0002/ })).toContainText("Suspended")

  await page.goto("/dashboard/admin/settings/licence")
  await expect(page.getByTestId("licence-status")).toHaveText("Suspended")
  // A suspended licence offers no key form (and the server refuses a key anyway: see tests/licence-service.test.ts).
  await expect(page.getByText("Your licence is suspended")).toBeVisible()
  await expect(page.locator("#licence-token")).toHaveCount(0)
})

test("Licence pages fit desktop, tablet and phone without horizontal scrolling", async ({ page }) => {
  await signIn(page)
  for (const [name, size] of Object.entries(VIEWPORTS)) {
    await page.setViewportSize(size)
    for (const url of ["/dashboard/admin/settings/licence", "/dashboard/admin/platform/licences"]) {
      await page.goto(url)
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible()
      expect(await horizontalOverflow(page), `${url} at ${name}`).toBeLessThanOrEqual(1)
    }
    await page.screenshot({ path: path.join(SHOTS, `platform-licences-${name}.png`), fullPage: true })
  }
})
