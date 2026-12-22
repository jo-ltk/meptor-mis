/** Regression tests for the "Bug-Hunt Retest Report" of 2026-12-22. */
import { expect, test, type Page } from "@playwright/test"
import { signInAsFirstAdmin, waitForHydration } from "./first-admin"

const run = Date.now().toString(36)
const field = (page: Page, name: string) => page.locator(`[name="${name}"]`).filter({ visible: true }).first()
async function setField(page: Page, name: string, text: string) {
  await expect(async () => {
    await field(page, name).fill(text)
    await expect(field(page, name)).toHaveValue(text, { timeout: 500 })
  }).toPass()
}
async function choose(page: Page, label: string, option?: string) {
  const box = page.getByRole("combobox", { name: label }).filter({ visible: true }).first()
  await box.click()
  const options = page.getByRole("option").filter({ visible: true })
  await (option ? options.filter({ hasText: option }) : options).first().click()
  await expect(options).toHaveCount(0)
}
async function slowPageData(page: Page, ms: number) {
  await page.route(/[?&]_rsc=/, async (route) => {
    await new Promise((r) => setTimeout(r, ms))
    await route.continue().catch(() => {})
  })
}
const inDays = (n: number) => {
  const [y, m, d] = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(Date.now() + n * 86_400_000)).split("-")
  return { typed: `${d}/${m}/${y}`, iso: `${y}-${m}-${d}` }
}
async function addCandidate(page: Page, name: string) {
  await page.goto("/dashboard/candidates/new")
  await waitForHydration(page, 'input[name="name"]')
  await setField(page, "name", name)
  await choose(page, "Lead source")
  await choose(page, "Current stage")
  await page.getByRole("button", { name: "Save candidate" }).click()
  await page.waitForURL(/lead=/)
}

test.beforeEach(async ({ page }) => {
  await signInAsFirstAdmin(page)
})

test("cancelling an import leaves the preview", async ({ page }) => {
  await page.goto("/dashboard/imports")
  await waitForHydration(page, "#file")
  const rows = Array.from({ length: 50 }, (_, i) => `BH${i}-${run},${inDays(-2).iso},Bulk ${i} ${run},98${String(Date.now() + i).slice(-8)},Google,Contacted`)
  const csv = ["Lead ID,Created On,Full Name,Mobile,Lead Source,Status", ...rows].join("\n")
  await page.setInputFiles("#file", { name: "bulk.csv", mimeType: "text/csv", buffer: Buffer.from(csv) })
  await page.getByRole("button", { name: "Check the data" }).click()
  await page.getByRole("button", { name: "Cancel import" }).click()
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancel import" }).click()
  await expect(page.getByText("Upload your Excel file", { exact: true })).toBeVisible()
})

test("archiving a candidate updates the figures without a reload, on a slow connection", async ({ page }) => {
  await addCandidate(page, `Stale One ${run}`)
  await addCandidate(page, `Stale Two ${run}`)
  const kpi = page.getByRole("region", { name: "Key figures" }).filter({ visible: true })
  const count = async () => Number(/Total enquiries\s*([\d,]+)/.exec(await kpi.innerText())?.[1])
  await expect(page.getByRole("button", { name: "Archive this record" })).toBeVisible()
  const before = await count()
  await slowPageData(page, 4_500)
  await page.getByRole("button", { name: "Archive this record" }).click()
  await page.getByRole("alertdialog").getByRole("textbox").fill("Not needed")
  await page.getByRole("alertdialog").getByRole("button", { name: "Archive record" }).click()
  await expect(page.getByText("Record archived.")).toBeVisible()
  const t0 = Date.now()
  await expect.poll(count, { timeout: 40_000 }).toBe(before - 1)
  console.log("KPI fresh after", Date.now() - t0, "ms")
  expect(Date.now() - t0).toBeLessThan(3_000) // well inside the 4.5 s the page data takes

  // T1: the archived record can then be deleted for good.
  await page.unroute(/[?&]_rsc=/)
  await page.goto("/dashboard/admin/archived")
  await page.getByRole("button", { name: `Permanently delete Stale Two ${run}` }).filter({ visible: true }).click()
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete permanently" }).click()
  await expect(page.getByText("Record permanently deleted.")).toBeVisible()
  await expect(page.getByRole("button", { name: `Restore Stale Two ${run}` })).toHaveCount(0)
})

test("global search opens a record, and shows none for nonsense", async ({ page }) => {
  const name = `Findme ${run}`
  await addCandidate(page, name)
  await page.goto("/dashboard")
  await waitForHydration(page, "header button")
  await page.getByRole("button", { name: "Search and quick actions" }).click()
  const search = page.getByRole("combobox", { name: "Search" })
  await search.fill("qqzzxxnothing")
  await expect(page.getByText("No records match")).toBeVisible()
  await expect(page.getByRole("option")).toHaveCount(0)
  await search.fill(name)
  await page.getByRole("option", { name: new RegExp(name) }).first().click()
  await page.waitForURL(/candidates\?.*lead=/)
})
