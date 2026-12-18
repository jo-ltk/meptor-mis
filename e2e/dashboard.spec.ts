import path from "node:path"
import { expect, test, type Page } from "@playwright/test"
import { signInAsFirstAdmin } from "./first-admin"

/**
 * Browser verification of Phase 5 (dashboard customisation) on the isolated e2e profile (throw-away PGlite
 * database). Viewports are resized, not device-emulated. Screenshots go to DASH_SHOTS (default test-results/dashboard).
 */
const SHOTS = process.env.DASH_SHOTS || path.join("test-results", "dashboard")
const VIEWPORTS = { desktop: { width: 1440, height: 900 }, tablet: { width: 768, height: 1024 }, mobile: { width: 390, height: 844 } }

async function signIn(page: Page) {
  await signInAsFirstAdmin(page)
}
const horizontalOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

test.describe.configure({ mode: "serial" })

test("Customize dashboard: preview, reorder, save, reload, cancel and restore", async ({ page }) => {
  await page.setViewportSize(VIEWPORTS.desktop)
  await signIn(page)
  await page.goto("/dashboard")
  await page.getByRole("button", { name: "Customize" }).click()
  const dialog = page.getByRole("dialog", { name: "Customize dashboard" })
  await expect(dialog).toBeVisible()
  const preview = dialog.getByTestId("dashboard-preview")
  await expect(preview).toContainText("At a glance → Enquiries and conversion → Outcomes and income → Charts and analysis → Latest imports")

  // Keyboard-accessible reorder and hide.
  await dialog.getByRole("button", { name: "Move Latest imports up" }).click()
  await dialog.getByRole("checkbox", { name: "Show Charts and analysis" }).click()
  await expect(preview).toContainText("At a glance → Enquiries and conversion → Outcomes and income → Latest imports")
  await expect(preview).not.toContainText("Charts and analysis")

  // Cancel discards.
  await dialog.getByRole("button", { name: "Cancel" }).click()
  await page.getByRole("button", { name: "Customize" }).click()
  await expect(page.getByTestId("dashboard-preview")).toContainText("Charts and analysis")

  // Save persists across a reload.
  await page.getByRole("checkbox", { name: "Show Latest imports" }).click()
  await page.getByRole("button", { name: "Move Charts and analysis up" }).click()
  await page.getByRole("button", { name: "Save", exact: true }).click()
  await expect(page.getByText("Your dashboard was saved.")).toBeVisible()
  await page.reload()
  await page.getByRole("button", { name: "Customize" }).click()
  await expect(page.getByTestId("dashboard-preview")).toContainText(
    "At a glance → Enquiries and conversion → Charts and analysis → Outcomes and income",
  )
  await expect(page.getByTestId("dashboard-preview")).not.toContainText("Latest imports")

  // A layout swaps the arrangement; restore returns to the organisation default.
  await page.getByRole("combobox", { name: "Layout" }).click()
  await page.getByRole("option", { name: "Analytics-focused" }).click()
  await expect(page.getByTestId("dashboard-preview")).toContainText("Charts and analysis → Outcomes and income")
  await page.getByRole("button", { name: "Use organisation default" }).click()
  await expect(page.getByText("Back to the organisation default.")).toBeVisible()
  await page.getByRole("button", { name: "Customize" }).click()
  await expect(page.getByTestId("dashboard-preview")).toContainText(
    "At a glance → Enquiries and conversion → Outcomes and income → Charts and analysis → Latest imports",
  )

  // The administrator can switch to the organisation default scope.
  await page.getByRole("combobox", { name: "Apply to" }).click()
  await page.getByRole("option", { name: "Organisation default" }).click()
  await expect(page.getByText("This is the default for everyone in your organisation")).toBeVisible()
  await page.screenshot({ path: path.join(SHOTS, "customize-desktop.png") })
})

test("Dashboard and customise dialog fit desktop, tablet and mobile without horizontal overflow", async ({ page }) => {
  await signIn(page)
  for (const [name, size] of Object.entries(VIEWPORTS)) {
    await page.setViewportSize(size)
    await page.goto("/dashboard")
    await expect(page.getByRole("heading", { name: /^Good (morning|afternoon|evening),/, level: 1 })).toBeVisible()
    expect(await horizontalOverflow(page), `${name} overflow`).toBeLessThanOrEqual(1)
    await page.getByRole("button", { name: "Customize" }).click()
    await expect(page.getByRole("dialog", { name: "Customize dashboard" })).toBeVisible()
    expect(await horizontalOverflow(page), `${name} dialog overflow`).toBeLessThanOrEqual(1)
    await page.screenshot({ path: path.join(SHOTS, `dashboard-${name}.png`) })
    await page.keyboard.press("Escape")
  }
})
