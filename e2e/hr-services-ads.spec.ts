import { expect, test, type Page } from "@playwright/test"
import { signInAsFirstAdmin, waitForHydration } from "./first-admin"

/** HR Services from a pasted message to converted, and the Meta and Google Ads pages: spend by month, by report, and the lists below. */
test.describe.configure({ mode: "serial" })

const run = process.env.HR_RUN || Date.now().toString().slice(-7)
const SUNRISE = `Sunrise Textiles ${run}`
const HARBOUR = `Harbour Foods ${run}`
const shot = (page: Page, name: string) =>
  process.env.HR_SHOTS ? page.screenshot({ path: `${process.env.HR_SHOTS}/${name}.png` }) : undefined
const row = (page: Page, name: string) =>
  page
    .getByRole("list", { name: /enquiry list$/i })
    .getByRole("listitem")
    .filter({ hasText: name })
const value = (page: Page, name: string) => page.locator(`[name="${name}"]`).filter({ visible: true })
const toast = (page: Page, text: string | RegExp) => expect(page.getByText(text).first()).toBeVisible()
const fits = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
async function openList(page: Page, query = "") {
  await page.goto(`/dashboard/hr-services${query}`)
  await waitForHydration(page, 'input[type="search"]')
}

test.beforeEach(async ({ page }) => {
  await signInAsFirstAdmin(page)
})

test("paste an enquiry and save it, with the AI switched off", async ({ page }) => {
  await page.route("**/api/drop-to-fill/ask", (route) => route.fulfill({ status: 503, body: "" }))
  await page.goto("/dashboard/leads/new?type=hr_service")
  await waitForHydration(page, 'input[name="name"]')
  await expect(page.getByLabel(/Or paste the WhatsApp message/)).toBeFocused()
  await shot(page, "01-add-empty")
  await page
    .getByLabel(/Or paste the WhatsApp message/)
    .fill(
      `Company name: ${SUNRISE}\nFull name: Ravi Menon\nPhone: +91 98${run}1\nEmail: ravi${run}@sunrise.example\nWe need payroll for 60 staff in Kochi.`,
    )
  await expect(value(page, "name")).toHaveValue(SUNRISE)
  await expect(value(page, "contactPerson")).toHaveValue("Ravi Menon")
  await expect(value(page, "email")).toHaveValue(`ravi${run}@sunrise.example`)
  await expect(value(page, "phone")).toHaveValue(new RegExp(`98${run}1`))
  await expect(value(page, "serviceType")).toHaveValue(/payroll/i)
  await expect(page.getByText(/Filled in:/)).toBeVisible()
  await shot(page, "02-add-filled")
  await page.getByRole("combobox", { name: "Lead source" }).click()
  await page.getByRole("option").nth(1).click()
  await page.getByRole("button", { name: /^Save/ }).click()
  await page.waitForURL(/\/dashboard\/hr-services\?.*lead=/)
  const dialog = page.getByRole("dialog")
  await expect(dialog.getByRole("heading", { name: SUNRISE })).toBeVisible()
  await shot(page, "03-profile")
  await dialog.getByRole("button", { name: "Close" }).click()
  await expect(row(page, SUNRISE)).toContainText("Ravi Menon")
})

test("what somebody typed is never replaced by the pasted message", async ({ page }) => {
  await page.goto("/dashboard/leads/new?type=hr_service")
  await waitForHydration(page, 'input[name="name"]')
  await value(page, "name").fill(HARBOUR)
  await page.getByLabel(/Or paste the WhatsApp message/).fill("Company name: Somebody Else\nPhone: 9847012345")
  await expect(value(page, "phone")).toHaveValue(/98470 ?12345/)
  await expect(value(page, "name")).toHaveValue(HARBOUR)
  await page.getByRole("combobox", { name: "Lead source" }).click()
  await page.getByRole("option").nth(1).click()
  await page.getByRole("button", { name: /^Save/ }).click()
  await page.waitForURL(/\/dashboard\/hr-services\?.*lead=/)
})

test("the next step moves the enquiry, keeps the note and plans the follow-up in one save", async ({ page }) => {
  await openList(page)
  await shot(page, "04-list")
  const dialog = page.getByRole("dialog")
  await row(page, SUNRISE)
    .getByRole("button", { name: `Contact them: ${SUNRISE}` })
    .click()
  await dialog.getByLabel(/What was said/).fill("Ravi wants a quote for 60 staff")
  await shot(page, "05-next-step")
  await dialog.getByRole("button", { name: /^Done, move to/ }).click()
  await toast(page, new RegExp(`${SUNRISE} moved to`))
  await expect(dialog).toBeHidden()
  await expect(row(page, SUNRISE).getByRole("button", { name: `Hold the consultation: ${SUNRISE}` })).toBeVisible()
  await row(page, SUNRISE)
    .getByRole("button", { name: `Actions for ${SUNRISE}` })
    .click()
  await page.getByRole("menuitem", { name: "View history" }).click()
  await expect(dialog.getByRole("list", { name: /history$/ })).toContainText("Ravi wants a quote for 60 staff")
  await shot(page, "06-history")
})

test("the list searches, filters and leads to the statistics", async ({ page }) => {
  await openList(page)
  await page.getByRole("searchbox").fill("ravi menon")
  await expect(row(page, SUNRISE)).toBeVisible()
  await expect(row(page, HARBOUR)).toBeHidden()
  await page.getByRole("link", { name: "Clear filters" }).click()
  await expect(row(page, HARBOUR)).toBeVisible()
  await page.getByRole("button", { name: "More actions", exact: true }).click()
  await page.getByRole("menuitem", { name: "Statistics" }).click()
  await page.waitForURL(/hr-services\/statistics/)
  await expect(page.getByRole("link", { name: /^Back to/ })).toBeVisible()
  await shot(page, "07-statistics")
})

for (const [path, label, report] of [
  [
    "meta-ads",
    "Meta Ads",
    "Reporting starts,Reporting ends,Campaign name,Amount spent (INR)\n2026-10-01,2026-10-31,Payroll,4000\n2026-11-01,2026-11-30,Payroll,5500.50\n",
  ],
  [
    "google-ads",
    "Google Ads",
    "Campaign report\nMonth,Campaign,Currency code,Cost\n2026-10-01,Payroll,INR,4000.00\n2026-11-01,Payroll,INR,5500.50\n",
  ],
] as const) {
  test(`${label}: type a month, drop a report, delete`, async ({ page }) => {
    await page.goto(`/dashboard/${path}`)
    await waitForHydration(page, "#ad-spend-h ~ *, main button")
    const spend = page.getByRole("list", { name: "Spend per month" })
    const month = (name: string) => spend.getByRole("button", { name: new RegExp(name) })
    const dialog = page.getByRole("dialog")
    await shot(page, `10-${path}`)
    await month("Sep").click()
    await dialog.getByLabel(/^Amount spent/).fill("-5")
    await page.keyboard.press("Enter")
    await expect(dialog.getByRole("alert")).toBeVisible()
    await dialog.getByLabel(/^Amount spent/).fill("12,500")
    await shot(page, `11-${path}-amount`)
    await page.keyboard.press("Enter")
    await toast(page, `${label} spend for Sep 2026 saved.`)
    await expect(month("Sep")).toContainText("12,500")
    // The same month again replaces it.
    await month("Sep").click()
    await expect(dialog.getByLabel(/^Amount spent/)).toHaveValue("12500")
    await dialog.getByLabel(/^Amount spent/).fill("9000")
    await dialog.getByRole("button", { name: "Save spend" }).click()
    await expect(month("Sep")).toContainText("9,000")

    await page.locator('input[type="file"]').setInputFiles({ name: "report.csv", mimeType: "text/csv", buffer: Buffer.from(report) })
    await expect(dialog.getByRole("list", { name: "Months in the report" }).getByRole("listitem")).toHaveCount(2)
    await shot(page, `12-${path}-report`)
    await dialog.getByRole("button", { name: "Save 2 months" }).click()
    await toast(page, `${label} spend saved for 2 months.`)
    await expect(month("Oct")).toContainText("4,000")
    await expect(month("Nov")).toContainText("5,500.5")

    await page.reload()
    await waitForHydration(page, "main button")
    for (const name of ["Sep", "Oct", "Nov"]) {
      await month(name).click()
      await dialog.getByRole("button", { name: "Delete this month" }).click()
      await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click()
      await expect(page.getByRole("alertdialog")).toBeHidden()
      await expect(dialog).toBeHidden()
      await expect(month(name)).toContainText("Add spend")
    }
    await page.getByRole("tab", { name: "HR Services" }).click()
    await expect(page).toHaveURL(/tab=hr_service/)
    await shot(page, `13-${path}-hr`)
  })
}

test("phone: nothing overflows on the list, the form and the ads page", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openList(page)
  await fits(page)
  await shot(page, "20-phone-list")
  await row(page, SUNRISE).getByRole("button", { name: SUNRISE, exact: true }).click()
  await expect(page.getByRole("dialog").getByRole("heading", { name: SUNRISE })).toBeVisible()
  await fits(page)
  await shot(page, "21-phone-profile")
  await page.goto("/dashboard/leads/new?type=hr_service")
  await waitForHydration(page, 'input[name="name"]')
  await fits(page)
  await shot(page, "22-phone-add")
  await page.goto("/dashboard/meta-ads")
  await waitForHydration(page, "main button")
  await fits(page)
  await shot(page, "23-phone-ads")
})
