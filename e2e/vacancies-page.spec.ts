import { expect, test, type Page } from "@playwright/test"
import { signInAsFirstAdmin, waitForHydration } from "./first-admin"

/** The Vacancies page from adding a job to filling, closing and deleting it, with the phone layout. */
test.describe.configure({ mode: "serial" })

const run = process.env.VACANCY_RUN || Date.now().toString().slice(-7)
const EMPLOYER = `Lakeside Hospital ${run}`
const NURSE = `Staff nurse ${run}`
const DRIVER = `Driver ${run}`
const ASHA = `Asha Menon ${run}`
const shot = (page: Page, name: string) =>
  process.env.VACANCY_SHOTS ? page.screenshot({ path: `${process.env.VACANCY_SHOTS}/${name}.png` }) : undefined

async function pick(page: Page, label: string, index = 1) {
  await page.getByRole("combobox", { name: label }).click()
  await page.getByRole("option").nth(index).click()
}
const row = (page: Page, title: string) =>
  page.getByRole("list", { name: "Vacancy list" }).getByRole("listitem").filter({ hasText: title })
async function openList(page: Page, query = "") {
  await page.goto(`/dashboard/vacancies${query}`)
  await waitForHydration(page, 'input[type="search"][aria-label="Search vacancies"]')
}

test.beforeEach(async ({ page }) => {
  await signInAsFirstAdmin(page)
})

test("add the first vacancy and land on its next step", async ({ page }) => {
  await page.goto("/dashboard/leads/new?type=employer")
  await waitForHydration(page, 'input[name="name"]')
  await page.locator('input[name="name"]').fill(EMPLOYER)
  await page.locator('input[name="location"]').fill("Kochi")
  await pick(page, "Lead source")
  await page.getByRole("button", { name: "Save employer" }).click()
  await page.waitForURL(/\/dashboard\/employers\?.*lead=/)
  await page.goto("/dashboard/candidates/new")
  await waitForHydration(page, 'input[name="name"]')
  await page.getByLabel(/Candidate name/).fill(ASHA)
  await page.locator('input[name="phone"]').fill(`96${run}3`)
  await page.locator('input[name="jobRole"]').fill("Staff nurse")
  await pick(page, "Lead source")
  const stage = page.getByRole("combobox", { name: "Current stage" }).filter({ visible: true })
  if ((await stage.count()) && !/enquiry/i.test(await stage.innerText())) await pick(page, "Current stage", 0)
  await page.getByRole("button", { name: "Save candidate" }).click()
  await page.waitForURL(/\/dashboard\/candidates\?.*lead=/)

  // "+ New > Vacancy" goes to this address.
  await page.goto("/dashboard/vacancies?add=1")
  const dialog = page.getByRole("dialog")
  await expect(dialog.getByRole("heading", { name: "Add a vacancy" })).toBeVisible()
  await waitForHydration(page, 'input[aria-label="Vacancy title"]')
  await dialog.getByLabel("Employer").selectOption({ label: `${EMPLOYER} (Kochi)` })
  await expect(dialog.getByLabel("Location")).toHaveValue("Kochi")
  await dialog.getByLabel("Vacancy title").fill(NURSE)
  await dialog.getByLabel("Requirement details").fill("BSc Nursing, 2 years ICU experience, Malayalam speaking")
  await shot(page, "01-add")
  await dialog.getByRole("button", { name: "Add vacancy" }).click()
  await expect(dialog.getByRole("heading", { name: NURSE })).toBeVisible()
  await expect(dialog.getByRole("region", { name: "Next step" })).toContainText("Share the first CV")
  await expect(dialog.getByRole("region", { name: "Suitable candidates" })).toContainText(ASHA)
  await shot(page, "02-new")
  await dialog.getByRole("button", { name: "Close", exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(page).not.toHaveURL(/add=/)
  await expect(row(page, NURSE)).toContainText("Needs candidates")
  await expect(row(page, NURSE)).toContainText("0 of 1 filled")
})

test("share a suggested CV, follow the candidate until they join, then close the vacancy", async ({ page }) => {
  await openList(page)
  const dialog = page.getByRole("dialog")
  await row(page, NURSE).getByRole("button", { name: NURSE, exact: true }).click()
  await dialog.getByRole("button", { name: `Share the CV of ${ASHA}` }).click()
  await expect(dialog.getByRole("heading", { name: `Share the CV of ${ASHA}` })).toBeVisible()
  await shot(page, "03-share-suggested")
  await dialog.getByRole("button", { name: "Record CV shared" }).click()
  await expect(dialog.getByRole("region", { name: "Next step" })).toContainText(`Ask for feedback on ${ASHA}`)
  await expect(dialog.getByRole("region", { name: "Candidates", exact: true })).toContainText(ASHA)
  await expect(dialog.getByRole("region", { name: "Suitable candidates" })).not.toContainText(ASHA)

  await dialog.getByRole("button", { name: `Update ${ASHA}` }).click()
  await dialog.getByRole("radio", { name: "Interviewed", exact: true }).check()
  await dialog.getByRole("textbox", { name: /Note/ }).fill("Good interview")
  await shot(page, "04-update")
  await dialog.getByRole("button", { name: "Save update" }).click()
  await expect(dialog.getByRole("region", { name: "Next step" })).toContainText(`Ask for a decision on ${ASHA}`)
  await expect(dialog.getByRole("region", { name: "Candidates", exact: true })).toContainText("Good interview")
  await shot(page, "05-profile")
  await dialog.getByRole("button", { name: "Close", exact: true }).click()
  await expect(row(page, NURSE)).toContainText("Interviewing")
  await shot(page, "06-list")

  // From the list: the next step opens the update of the one candidate it is about.
  await row(page, NURSE)
    .getByRole("button", { name: `Ask for a decision on ${ASHA}` })
    .click()
  await dialog.getByRole("radio", { name: "Joined", exact: true }).check()
  await dialog.getByRole("button", { name: "Save update" }).click()
  await expect(dialog.getByRole("region", { name: "Next step" })).toContainText("All positions filled")
  await dialog.getByRole("button", { name: "Close it" }).click()
  await expect(dialog.getByRole("button", { name: `Reopen vacancy ${NURSE}` })).toBeVisible()
  await expect(dialog.getByText(/Cannot be deleted/)).toBeVisible()
  await dialog.getByRole("button", { name: "Close", exact: true }).click()
  await expect(row(page, NURSE)).toBeHidden()
  await page.getByRole("link", { name: /^Closed/ }).click()
  await expect(row(page, NURSE)).toContainText("1 of 1 filled")
})

test("search, filter, edit, close and delete", async ({ page }) => {
  await openList(page)
  const dialog = page.getByRole("dialog")
  await page.getByRole("button", { name: "Add vacancy" }).first().click()
  await dialog.getByLabel("Employer").selectOption({ label: `${EMPLOYER} (Kochi)` })
  await dialog.getByLabel("Vacancy title").fill("Drivr")
  await dialog.getByRole("button", { name: "Cancel" }).click()
  const ask = page.getByRole("alertdialog")
  await expect(ask).toBeVisible()
  await ask.getByRole("button").first().click()
  // While the question fades out it still swallows clicks.
  await expect(ask).toBeHidden()
  await dialog.getByLabel("Vacancy title").fill(DRIVER)
  await dialog.getByRole("button", { name: "Add vacancy" }).click()
  await expect(dialog.getByRole("heading", { name: DRIVER })).toBeVisible()
  await dialog.getByRole("button", { name: "Edit" }).click()
  await dialog.getByLabel("Positions").fill("3")
  await dialog.getByRole("button", { name: "Save changes" }).click()
  await expect(dialog.getByText("0 of 3")).toBeVisible()
  await dialog.getByRole("button", { name: "Close", exact: true }).click()
  await expect(row(page, DRIVER)).toContainText("0 of 3 filled")

  const box = page.getByRole("searchbox", { name: "Search vacancies" })
  await box.fill(DRIVER)
  await expect(page).toHaveURL(/q=Driver/)
  await expect(row(page, DRIVER)).toBeVisible()
  await box.fill("no-such-job")
  await expect(page.getByText("No vacancies here")).toBeVisible()
  await page.getByRole("link", { name: "Show all vacancies" }).click()
  await expect(row(page, NURSE)).toBeVisible()
  await page.getByLabel("Filter by employer").click()
  await page.getByRole("option", { name: EMPLOYER }).click()
  await expect(page).toHaveURL(/employer=/)
  await expect(row(page, DRIVER)).toBeVisible()

  await row(page, DRIVER)
    .getByRole("button", { name: `Actions for ${DRIVER}` })
    .click()
  await page.getByRole("menuitem", { name: "Close vacancy" }).click()
  await expect(row(page, DRIVER)).toContainText("Closed on")
  await row(page, DRIVER).getByRole("button", { name: DRIVER, exact: true }).click()
  await dialog.getByRole("button", { name: `Delete vacancy ${DRIVER}` }).click()
  await ask.getByRole("button", { name: "Delete vacancy" }).click()
  await expect(dialog).toBeHidden()
  await expect(row(page, DRIVER)).toBeHidden()
})

test("a link to a vacancy that does not exist says so", async ({ page }) => {
  const dialog = page.getByRole("dialog")
  await openList(page, "?vacancy=00000000-0000-4000-8000-000000000000")
  await expect(dialog.getByRole("heading", { name: "Vacancy not found" })).toBeVisible()
  await dialog.getByRole("button", { name: "Close", exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(page).not.toHaveURL(/vacancy=/)
})

test("phone: nothing overflows, and the main actions work", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const fits = async () =>
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
  await openList(page, "?status=all")
  await fits()
  await shot(page, "20-phone-list")
  const dialog = page.getByRole("dialog")
  await row(page, NURSE).getByRole("button", { name: NURSE, exact: true }).click()
  await dialog.getByRole("button", { name: `Reopen vacancy ${NURSE}` }).click()
  await expect(dialog.getByRole("button", { name: "Share a CV" })).toBeVisible()
  await fits()
  await shot(page, "21-phone-profile")
  await dialog.getByRole("button", { name: `Update ${ASHA}` }).click()
  await expect(dialog.getByText("What is the result?")).toBeVisible()
  await fits()
  await shot(page, "22-phone-update")
  await dialog.getByRole("button", { name: "Cancel" }).click()
  await dialog.getByRole("button", { name: "Close", exact: true }).click()
  await expect(dialog).toBeHidden()
  await shot(page, "23-phone-open")
  await page.getByRole("button", { name: "Add vacancy" }).first().click()
  await expect(dialog.getByLabel("Vacancy title")).toBeVisible()
  await fits()
  await shot(page, "24-phone-add")
})
