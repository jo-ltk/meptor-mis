import { expect, test } from "@playwright/test"
import { signInAsFirstAdmin } from "../first-admin"

for (const [path, label] of [
  ["meta-ads", "Meta Ads"],
  ["google-ads", "Google Ads"],
] as const) {
  test(`${label} spend: create, update, delete`, async ({ page }) => {
    test.setTimeout(120_000)
    await signInAsFirstAdmin(page)
    await page.goto(`/dashboard/${path}`)
    await page.getByRole("button", { name: /(Enter|Edit) ad spend/ }).click()
    const dlg = page.getByRole("dialog")
    await dlg.locator("#spend-month").fill("2026-11")
    await dlg.locator("#spend-amount").fill("12500.50")
    await dlg.locator("#spend-notes").fill("includes GST")
    await dlg.getByRole("button", { name: "Save" }).click()
    await expect(page.getByText(/spend for November 2026 saved/)).toBeVisible({ timeout: 30_000 })
    const savedRefreshStarted = Date.now()
    await expect(dlg.getByRole("button", { name: "Save spend" })).toBeEnabled({ timeout: 30_000 })
    console.log(`${label} post-save refresh: ${Date.now() - savedRefreshStarted}ms`)
    await expect(dlg.getByText("includes GST")).toBeVisible()
    // update: same month replaces
    await dlg.getByRole("button", { name: "Edit November 2026" }).click()
    await expect(dlg.locator("#spend-amount")).toHaveValue("12500.5")
    await dlg.locator("#spend-amount").fill("9000")
    await dlg.getByRole("button", { name: "Save" }).click()
    await expect(dlg.getByText("9,000")).toBeVisible({ timeout: 30_000 })
    // validation: negative
    await dlg.locator("#spend-amount").fill("-5")
    await dlg.getByRole("button", { name: "Save" }).click()
    await expect(page.getByText(/cannot be negative/)).toBeVisible()
    const invalidRefreshStarted = Date.now()
    await expect(dlg.getByRole("button", { name: "Save spend" })).toBeEnabled({ timeout: 30_000 })
    console.log(`${label} post-invalid state recovery: ${Date.now() - invalidRefreshStarted}ms`)
    await expect(dlg.getByRole("button", { name: "Delete November 2026" })).toBeEnabled()
    // delete
    await dlg.getByRole("button", { name: "Delete November 2026" }).click()
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click()
    await expect(page.getByText("Spend deleted.")).toBeVisible({ timeout: 30_000 })
    await expect(dlg.getByRole("button", { name: "Edit November 2026" })).toHaveCount(0)
  })
}
