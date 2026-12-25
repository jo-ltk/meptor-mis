import { expect, test, type Page } from "@playwright/test"
import { signInAsFirstAdmin, waitForHydration } from "./first-admin"

/** The Vacancies page from adding a job to filling, closing and deleting it, with the phone layout. */
test.describe.configure({ mode: "serial" })

const run = process.env.VACANCY_RUN || Date.now().toString().slice(-7)
const EMPLOYER = `Lakeside Hospital ${run}`
const NURSE = `Staff nurse ${run}`
const DRIVER = `Driver ${run}`
const ASHA = `Asha Menon ${run}`
const BINU = `Binu Thomas ${run}`
const shot = (page: Page, name: string) =>
  process.env.VACANCY_SHOTS ? page.screenshot({ path: `${process.env.VACANCY_SHOTS}/${name}.png` }) : undefined

async function pick(page: Page, label: string, index = 1) {
  await page.getByRole("combobox", { name: label }).click()
  await page.getByRole("option").nth(index).click()
}
const row = (page: Page, title: string) => page.getByRole("list", { name: "Vacancy list" }).getByRole("listitem").filter({ hasText: title })
const card = (page: Page, name: string) => page.getByRole("dialog").getByRole("group", { name })
const step = (page: Page, name: string) => page.getByRole("dialog").getByRole("list", { name, exact: true })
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
  for (const [name, phone] of [
    [ASHA, `96${run}3`],
    [BINU, `95${run}4`],
  ]) {
    await page.goto("/dashboard/candidates/new")
    await waitForHydration(page, 'input[name="name"]')
    await page.getByLabel(/Candidate name/).fill(name)
    await page.locator('input[name="phone"]').fill(phone)
    await page.locator('input[name="jobRole"]').fill("Staff nurse")
    await pick(page, "Lead source")
    const stage = page.getByRole("combobox", { name: "Current stage" }).filter({ visible: true })
    if ((await stage.count()) && !/enquiry/i.test(await stage.innerText())) await pick(page, "Current stage", 0)
    await page.getByRole("button", { name: "Save candidate" }).click()
    await page.waitForURL(/\/dashboard\/candidates\?.*lead=/)
  }

  // "+ New > Vacancy" goes to this address.
  await page.goto("/dashboard/vacancies?add=1")
  const dialog = page.getByRole("dialog")
  await expect(dialog.getByRole("heading", { name: "Add a vacancy" })).toBeVisible()
  await waitForHydration(page, 'input[aria-label="Vacancy title"]')
  // The employer's message fills the form in.
  await dialog
    .getByLabel("Requirement details")
    .fill(`Hi, this is ${EMPLOYER}. We need 2 staff nurses with 2 years ICU experience. Malayalam speaking.`)
  await expect(dialog.getByRole("status")).toContainText("Filled in from the message")
  await expect(dialog.getByRole("combobox", { name: "Employer" })).toContainText(EMPLOYER)
  await expect(dialog.getByLabel("Positions")).toHaveValue("2")
  await expect(dialog.getByLabel("Vacancy title")).toHaveValue(/staff nurse/i)
  await expect(dialog.getByLabel("Location")).toHaveValue("Kochi")
  await shot(page, "01-add")
  await dialog.getByLabel("Vacancy title").fill(NURSE)
  await dialog.getByRole("button", { name: "Add vacancy" }).click()
  await expect(dialog.getByRole("heading", { name: NURSE })).toBeVisible()
  await expect(step(page, "Good matches")).toContainText(ASHA)
  await expect(step(page, "Good matches")).toContainText(BINU)
  await shot(page, "02-new")
  await dialog.getByRole("button", { name: "Close", exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(page).not.toHaveURL(/add=/)
  await expect(row(page, NURSE)).toContainText("Needs candidates")
  await expect(row(page, NURSE)).toContainText("0 of 2 filled")
})

test("share a match, follow the candidates until they join, then close the vacancy", async ({ page }) => {
  await openList(page)
  const dialog = page.getByRole("dialog")
  const ask = page.getByRole("alertdialog")
  await row(page, NURSE).getByRole("button", { name: NURSE, exact: true }).click()

  // One press shares the CV; a drag does the same.
  await dialog.getByRole("button", { name: `Share the CV of ${ASHA}` }).click()
  await expect(step(page, "CV shared")).toContainText(ASHA)
  await expect(step(page, "Good matches")).not.toContainText(ASHA)
  await card(page, BINU).dragTo(step(page, "CV shared"))
  await expect(step(page, "CV shared")).toContainText(BINU)
  await expect(page.getByText(`CV of ${BINU} shared`)).toBeVisible()
  await shot(page, "03-shared")

  await dialog.getByRole("button", { name: `Move ${ASHA} to Interview` }).click()
  await expect(step(page, "Interview")).toContainText(ASHA)
  await dialog.getByRole("button", { name: "Add interview date" }).click()
  await expect(dialog.getByRole("heading", { name: ASHA })).toBeVisible()
  await dialog.getByRole("textbox", { name: /Note/ }).fill("Good interview")
  await dialog.getByRole("radio", { name: "Interviewed", exact: true }).check()
  await shot(page, "04-details")
  await dialog.getByRole("button", { name: /^Save/ }).click()
  await expect(step(page, "Interview")).toContainText("Good interview")

  // The keyboard moves a card too.
  await card(page, BINU).focus()
  await page.keyboard.press("Space")
  await page.keyboard.press("ArrowRight")
  await page.keyboard.press("Space")
  await expect(step(page, "Interview")).toContainText(BINU)
  await expect(page.getByText(`${BINU} moved to Interview.`)).toBeVisible()
  await shot(page, "05-board")
  await dialog.getByRole("button", { name: "Close", exact: true }).click()
  await expect(row(page, NURSE)).toContainText("Interviewing")
  await shot(page, "06-list")

  // From the list: the next step opens the board.
  await row(page, NURSE)
    .getByRole("button", { name: /Add the interview date/ })
    .click()
  for (const name of [ASHA, BINU]) {
    await dialog.getByRole("button", { name: `Move ${name} to Selected` }).click()
    await expect(step(page, "Selected")).toContainText(name)
    await dialog.getByRole("button", { name: `Move ${name} to Joined` }).click()
    // A joining counts in the reports, so it is asked first.
    await ask.getByRole("button", { name: "Yes, joined" }).click()
    await expect(ask).toBeHidden()
    await expect(step(page, "Joined")).toContainText(name)
  }
  await expect(dialog.getByRole("region", { name: "Next step" })).toContainText("All positions are filled")
  await shot(page, "07-filled")
  await dialog.getByRole("button", { name: "Close vacancy" }).click()
  await expect(dialog.getByRole("button", { name: `Reopen vacancy ${NURSE}` })).toBeVisible()
  await expect(dialog.getByText(/Cannot be deleted/)).toBeVisible()
  await dialog.getByRole("button", { name: "Close", exact: true }).click()
  await expect(row(page, NURSE)).toBeHidden()
  await page.getByRole("tab", { name: /^Closed/ }).click()
  await expect(row(page, NURSE)).toContainText("2 of 2 filled")
})

test("search, filter, edit, close and delete", async ({ page }) => {
  await openList(page)
  const dialog = page.getByRole("dialog")
  await page.getByRole("button", { name: "Add vacancy" }).first().click()
  await dialog.getByRole("combobox", { name: "Employer" }).click()
  await page.getByRole("option", { name: `${EMPLOYER} (Kochi)` }).click()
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
  await page.getByRole("button", { name: "Filter", exact: true }).click()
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
  await fits()
  await shot(page, "21-phone-board")
  await dialog.getByRole("button", { name: `More for ${ASHA}` }).click()
  await page.getByRole("menuitem", { name: "Interview date, note, details" }).click()
  await expect(dialog.getByRole("heading", { name: ASHA })).toBeVisible()
  await fits()
  await shot(page, "22-phone-details")
  await dialog.getByRole("button", { name: "Cancel" }).click()
  await dialog.getByRole("button", { name: "Close", exact: true }).click()
  await expect(dialog).toBeHidden()
  await shot(page, "23-phone-open")
  await page.getByRole("button", { name: "Add vacancy" }).first().click()
  await expect(dialog.getByLabel("Vacancy title")).toBeVisible()
  await fits()
  await shot(page, "24-phone-add")
})
