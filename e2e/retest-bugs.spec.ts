/**
 * Regression tests for the "Retest Report (after push to main)" of 2026-12-22. The live site answers slowly, so the
 * "figures stay old until a manual reload" checks delay every page-data response like a slow connection does.
 */
import { expect, test, type Page } from "@playwright/test"
import { signInAsFirstAdmin, waitForHydration } from "./first-admin"

const run = Date.now().toString(36)
const PHONE = { width: 390, height: 844 }
const field = (page: Page, name: string) => page.locator(`[name="${name}"]`).filter({ visible: true }).first()
const dateBox = (page: Page, label: string) => page.getByRole("textbox", { name: label }).filter({ visible: true }).first()
const inDays = (n: number) => {
  const [y, m, d] = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(Date.now() + n * 86_400_000)).split("-")
  return `${d}/${m}/${y}`
}

async function setField(page: Page, name: string, text: string) {
  await expect(async () => {
    await field(page, name).fill(text)
    await expect(field(page, name)).toHaveValue(text, { timeout: 500 })
  }).toPass()
}
async function choose(page: Page, label: string, option: string) {
  const box = page.getByRole("combobox", { name: label }).filter({ visible: true }).first()
  await box.click()
  await page.getByRole("option", { name: option, exact: true }).filter({ visible: true }).first().click()
  await expect(box).toContainText(option)
  await expect(page.getByRole("option").filter({ visible: true })).toHaveCount(0)
}
async function typeDate(page: Page, label: string, text: string) {
  await dateBox(page, label).click()
  await page.keyboard.press("Control+A")
  await page.keyboard.type(text)
  await page.keyboard.press("Tab")
}
async function newCompany(page: Page, name: string) {
  await page.goto("/dashboard/companies")
  await waitForHydration(page, 'input[name="name"]')
  await setField(page, "name", name)
  await page.getByRole("button", { name: "Create company" }).click()
  await page.waitForURL(/\/companies\/[0-9a-f-]{36}/)
}
async function newEnquiry(page: Page, company: string) {
  await newCompany(page, company)
  await setField(page, "description", "Payroll")
  await page.getByRole("button", { name: "Create enquiry" }).click()
  await page.waitForURL(/\/enquiries\/[0-9a-f-]{36}/)
}
/** Page data (server component) answers take this long; the saves themselves are not delayed. */
async function slowPageData(page: Page, ms: number) {
  await page.route(/[?&]_rsc=/, async (route) => {
    await new Promise((r) => setTimeout(r, ms))
    await route.continue().catch(() => {})
  })
}
const mainText = async (page: Page) =>
  (await page.locator("main").filter({ visible: true }).last().innerText()).replace(/\s+/g, " ")

test.beforeEach(async ({ page }) => {
  await signInAsFirstAdmin(page)
})

for (const size of ["desktop", "phone"] as const) {
  test(`a saved follow-up empties the form, so pressing Save again does not record it twice (${size})`, async ({ page }) => {
    if (size === "phone") await page.setViewportSize(PHONE)
    await newEnquiry(page, `Follow ${size} ${run}`)
    await choose(page, "Outcome", "Connected")
    await setField(page, "nextAction", "Send the proposal")
    const save = page.getByRole("button", { name: "Save follow-up" }).filter({ visible: true })
    await save.click()
    await expect(page.getByRole("cell", { name: /Send the proposal/ })).toHaveCount(1)
    await expect(field(page, "nextAction")).toHaveValue("")
    await save.click()
    await expect(page.locator(`[data-form-field="outcome"]`)).toContainText("Choose an outcome.")
    await page.reload()
    await expect(page.getByRole("cell", { name: /Send the proposal/ })).toHaveCount(1)
  })

  test(`a wrong date gives the real reason and can be corrected in place (${size})`, async ({ page }) => {
    if (size === "phone") await page.setViewportSize(PHONE)
    await page.goto("/dashboard/candidates/new")
    await waitForHydration(page, 'input[name="name"]')
    await page.getByText("More details").click()
    const shell = page.locator('[data-form-field="enquiryDate"]').filter({ visible: true })
    const today = await dateBox(page, "Enquiry date").inputValue()
    await typeDate(page, "Enquiry date", inDays(9))
    await expect(shell).toContainText("Enquiry date can't be in the future.")
    // Back to the date it had before: no value change is reported, which used to leave the field stuck.
    await typeDate(page, "Enquiry date", today)
    await expect(shell).not.toContainText("can't be in the future")
    await typeDate(page, "Enquiry date", inDays(9))
    await expect(shell).toContainText("can't be in the future")
    await typeDate(page, "Enquiry date", inDays(-3))
    await expect(shell).not.toContainText("can't be in the future")
    await typeDate(page, "Enquiry date", "12/")
    await expect(shell).toContainText("Enter a complete date")
  })
}

test("an enquiry cannot be dated in the future, and a next action cannot be scheduled in the past", async ({ page }) => {
  await newCompany(page, `Future ${run}`)
  await setField(page, "description", "Payroll")
  await typeDate(page, "Enquiry date", inDays(9))
  await expect(page.getByText("Enquiry date can't be in the future.")).toBeVisible()
  await page.getByRole("button", { name: "Create enquiry" }).click()
  await expect(page).toHaveURL(/\/companies\//)
  await typeDate(page, "Enquiry date", inDays(0))
  await page.getByRole("button", { name: "Create enquiry" }).click()
  await page.waitForURL(/\/enquiries\/[0-9a-f-]{36}/)
  await typeDate(page, "Schedule next action", inDays(-5))
  await expect(page.getByText("Schedule next action can't be in the past.")).toBeVisible()
})

test("ad spend figures follow a save and a delete without a reload, on a slow connection", async ({ page }) => {
  await page.goto("/dashboard/google-ads")
  await waitForHydration(page, "main button")
  const spend = page.locator("section", { has: page.locator("#ad-spend-h") }).filter({ visible: true })
  await slowPageData(page, 4_500)
  const month = page.getByRole("list", { name: "Spend per month" }).getByRole("button").first()
  const amount = page.getByLabel(/^Amount spent/)
  await month.click()
  await amount.fill("31000")
  await page.getByRole("button", { name: "Save spend" }).click()
  await expect(spend).not.toContainText("Not entered", { timeout: 20_000 })
  await expect(amount).toBeHidden()
  // The delete button is there once the page has been read again.
  await month.click()
  await page.getByRole("button", { name: "Delete this month" }).click({ timeout: 30_000 })
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click()
  await expect(spend).toContainText("Not entered", { timeout: 20_000 })
})

test("income totals follow a new record without a reload, on a slow connection", async ({ page }) => {
  await page.goto("/dashboard/income")
  await waitForHydration(page, "main button")
  await slowPageData(page, 4_500)
  await page.getByRole("button", { name: "Add income record" }).click()
  await setField(page, "externalId", `SLOW-${run}`)
  await typeDate(page, "Income date", inDays(0))
  await setField(page, "amount", "7654321")
  await page.getByRole("button", { name: "Create record" }).click()
  await expect(page.getByText("Income record created.")).toBeVisible()
  await page.getByRole("dialog").waitFor({ state: "hidden" })
  // Once in the list; the second one is the total.
  await expect.poll(async () => (await mainText(page)).match(/76,54,321/g)?.length ?? 0, { timeout: 25_000 }).toBeGreaterThan(1)
})

test("marking a quotation as sent says that nothing is emailed", async ({ page }) => {
  await newEnquiry(page, `Quote ${run}`)
  await page.locator('[name="itemDescription"]').first().fill("Payroll")
  await page.locator('[name="itemUnitPrice"]').first().fill("100")
  await page.getByRole("button", { name: "Save draft quotation" }).click()
  await page.waitForURL(/\/quotations\/[0-9a-f-]{36}/)
  await page.getByRole("button", { name: "Mark as sent" }).click()
  await expect(page.getByRole("alertdialog")).toContainText("does not email")
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click()
})

test("the archived list count follows the search box", async ({ page }) => {
  for (const n of ["One", "Two"]) {
    await newCompany(page, `Archived ${n} ${run}`)
    await page.getByRole("button", { name: /^Archive/ }).first().click()
    const dialog = page.getByRole("alertdialog")
    if (await dialog.getByRole("textbox").count()) await dialog.getByRole("textbox").fill("Not needed")
    await dialog.getByRole("button", { name: /Archive/ }).click()
    await dialog.waitFor({ state: "hidden" })
    await page.waitForURL(/saved=archived/)
  }
  await page.goto("/dashboard/admin/archived?tab=business")
  await expect(page.getByRole("button", { name: `Restore company Archived One ${run}` })).toBeVisible()
  await page.getByPlaceholder(/^Search archived/).fill(`Archived One ${run}`)
  await expect(page.getByRole("button", { name: /^Restore company/ })).toHaveCount(1)
  const pager = page.getByRole("navigation", { name: "Pagination" }).last()
  await expect(pager).toHaveText(/Showing 1(?!\d)/)
})
