import { expect, test, type Page } from "@playwright/test"
import { signInAsFirstAdmin, waitForHydration } from "./first-admin"

/** The Candidates page from adding someone to archiving them: list, search, filters, quick actions, profile, edit, phone layout. */
test.describe.configure({ mode: "serial" })

const run = Date.now().toString().slice(-7)
const PRIYA = `Priya Nair ${run}`
const ARUN = `Arun Das ${run}`
const shot = (page: Page, name: string) =>
  process.env.CANDIDATE_SHOTS ? page.screenshot({ path: `${process.env.CANDIDATE_SHOTS}/${name}.png` }) : undefined

async function pick(page: Page, label: string, index = 1) {
  await page.getByRole("combobox", { name: label }).click()
  await page.getByRole("option").nth(index).click()
}
const row = (page: Page, name: string) => page.getByRole("list", { name: "Candidate list" }).getByRole("listitem").filter({ hasText: name })
const saved = (page: Page, text: string | RegExp) => expect(page.getByText(text).first()).toBeVisible()

test.beforeEach(async ({ page }) => {
  await signInAsFirstAdmin(page)
})

test("add a candidate with only the needed fields, then a second one with a follow-up", async ({ page }) => {
  await page.goto("/dashboard/candidates/new")
  await waitForHydration(page, 'input[name="name"]')
  await shot(page, "01-add")
  await page.getByRole("button", { name: "Save candidate" }).click()
  await expect(page.getByText("Enter the candidate's name.").first()).toBeVisible()
  await page.getByLabel(/Candidate name/).fill(PRIYA)
  await page.locator('input[name="phone"]').fill(`98${run}1`)
  await page.locator('input[name="jobRole"]').fill("Staff nurse")
  await pick(page, "Lead source")
  await page.getByRole("button", { name: "Save candidate" }).click()
  await page.waitForURL(/\/dashboard\/candidates\?.*lead=/)
  const profile = page.getByRole("dialog")
  await expect(profile.getByRole("heading", { name: PRIYA })).toBeVisible()
  await shot(page, "02-profile")
  await profile.getByRole("button", { name: "Close" }).click()
  await expect(profile).toBeHidden()
  await expect(page).not.toHaveURL(/lead=/)
  await expect(row(page, PRIYA)).toContainText("Staff nurse")

  await page.goto("/dashboard/candidates/new")
  await waitForHydration(page, 'input[name="name"]')
  await page.getByLabel(/Candidate name/).fill(ARUN)
  await page.locator('input[name="phone"]').fill(`97${run}2`)
  await page.locator('input[name="jobRole"]').fill("Driver")
  await page.locator('input[name="assignedTo"]').fill("Meera")
  await pick(page, "Lead source")
  await page.getByText("More details").click()
  await page.locator('input[name="email"]').fill(`arun${run}@example.test`)
  await page.getByRole("button", { name: "Save candidate" }).click()
  await page.waitForURL(/\/dashboard\/candidates\?.*lead=/)
  await expect(page.getByRole("dialog").getByText(`arun${run}@example.test`)).toBeVisible()
})

test("search by part of a phone number, filter, sort and clear", async ({ page }) => {
  await page.goto("/dashboard/candidates")
  const box = page.getByRole("searchbox", { name: "Search candidates" })
  await waitForHydration(page, 'input[type="search"][aria-label="Search candidates"]')
  await box.fill(`${run}1`)
  await expect(row(page, PRIYA)).toBeVisible()
  await expect(row(page, ARUN)).toBeHidden()
  await expect(page).toHaveURL(/q=/)
  await box.fill("nobody-has-this-name")
  await expect(page.getByText("No matches")).toBeVisible()
  await shot(page, "03-nothing-found")
  await page.getByRole("link", { name: "Clear filters" }).click()
  await expect(row(page, ARUN)).toBeVisible()
  await expect(box).toHaveValue("")
  await page.getByRole("button", { name: "Filters", exact: true }).click()
  await shot(page, "03b-filter")
  await page.getByLabel("Filter by assigned person").click()
  await page.getByRole("option", { name: "Meera" }).click()
  await expect(row(page, PRIYA)).toBeHidden()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("button", { name: "Filters 1 in use" })).toBeVisible()
  await page.getByRole("link", { name: "Clear filters" }).click()
  await expect(row(page, PRIYA)).toBeVisible()
  await page.getByRole("button", { name: "Filters", exact: true }).click()
  await page.getByLabel("Sort candidates").click()
  await page.getByRole("option", { name: "Name A to Z" }).click()
  await expect(page).toHaveURL(/sort=name/)
  await expect(page.getByRole("list", { name: "Candidate list" }).getByRole("listitem").first()).toContainText("Arun")
  await shot(page, "04-list")
})

test("change the stage and handle a follow-up from the list", async ({ page }) => {
  await page.goto("/dashboard/candidates")
  await waitForHydration(page, 'input[type="search"][aria-label="Search candidates"]')
  // Nobody has their CV yet, so that is the next step; a follow-up is planned from the menu.
  await expect(row(page, PRIYA).getByRole("button", { name: `Find a job: ${PRIYA}` })).toBeVisible()
  await row(page, PRIYA)
    .getByRole("button", { name: `Actions for ${PRIYA}` })
    .click()
  await page.getByRole("menuitem", { name: "Plan follow-up" }).click()
  await page.getByRole("dialog").getByRole("button", { name: "Today" }).click()
  await shot(page, "05-follow-up")
  await page.getByRole("dialog").getByRole("button", { name: "Save follow-up" }).click()
  await saved(page, /Follow-up planned for/)
  await expect(row(page, PRIYA).getByRole("button", { name: `Follow up today: ${PRIYA}` })).toBeVisible()
  await page.getByRole("tab", { name: /Follow-up due/ }).click()
  await expect(page).toHaveURL(/view=due/)
  await expect(row(page, PRIYA)).toBeVisible()
  await expect(row(page, ARUN)).toBeHidden()
  await page.getByRole("tab", { name: /^All/ }).click()
  await expect(page).not.toHaveURL(/view=due/)

  await row(page, PRIYA)
    .getByRole("button", { name: `Follow up today: ${PRIYA}` })
    .click()
  await page.getByRole("dialog").getByText("It is done, and I need to follow up again").click()
  await page.getByRole("dialog").getByRole("button", { name: "In a week" }).click()
  await page.getByRole("dialog").getByRole("button", { name: "Mark as done" }).click()
  await saved(page, /Done. Next follow-up on/)
  await expect(row(page, PRIYA).getByRole("button", { name: /^Follow up on / })).toBeVisible()

  await row(page, PRIYA)
    .getByRole("combobox", { name: /Change stage of/ })
    .click()
  await page.getByRole("option").nth(1).click()
  // A pick saves at once, without a pop-up.
  await saved(page, new RegExp(`${PRIYA} moved to`))
  await expect(page.getByRole("dialog")).toBeHidden()
  const dialog = page.getByRole("dialog")

  await row(page, PRIYA)
    .getByRole("button", { name: `Actions for ${PRIYA}` })
    .click()
  await shot(page, "07-menu")
  await page.getByRole("menuitem", { name: "View history" }).click()
  await expect(dialog.getByRole("list", { name: "Candidate history" }).getByRole("listitem")).toHaveCount(2)
  await shot(page, "08-history")
  // From the profile: the quick action opens on its own and the profile comes back after it.
  await dialog.getByRole("button", { name: "Change stage" }).click()
  await expect(dialog.getByText("Where is this candidate now?")).toBeVisible()
  await dialog.getByRole("button", { name: "Cancel" }).click()
  await expect(dialog.getByRole("heading", { name: PRIYA })).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(dialog).toBeHidden()
})

test("edit, guard unsaved typing, share the CV and archive", async ({ page }) => {
  await page.goto("/dashboard/candidates")
  await waitForHydration(page, 'input[type="search"][aria-label="Search candidates"]')
  await row(page, ARUN).getByRole("button", { name: ARUN, exact: true }).click()
  const dialog = page.getByRole("dialog")
  await dialog.getByRole("button", { name: "More actions" }).click()
  await page.getByRole("menuitem", { name: "Edit", exact: true }).click()
  await dialog.locator('input[name="jobRole"]').fill("Senior driver")
  await shot(page, "09-edit")
  await page.keyboard.press("Escape")
  const ask = page.getByRole("alertdialog")
  await ask.getByRole("button", { name: "Keep editing" }).click()
  await expect(ask).toHaveCount(0)
  await expect(dialog.locator('input[name="jobRole"]')).toHaveValue("Senior driver")
  await dialog.getByRole("button", { name: "Save changes" }).click()
  await saved(page, "Changes saved.")
  await expect(dialog.getByText("Senior driver").first()).toBeVisible()
  await dialog.getByRole("tab", { name: "Jobs" }).click()
  await expect(dialog.getByRole("region", { name: "Find a job" })).toBeVisible()
  await shot(page, "10-share")
  await dialog.getByRole("button", { name: "More actions" }).click()
  await page.getByRole("menuitem", { name: "Archive candidate" }).click()
  await ask.getByLabel(/Reason/).fill("Test archive")
  await ask.getByRole("button", { name: "Archive candidate" }).click()
  await saved(page, "Candidate archived.")
  await expect(dialog).toBeHidden()
  await expect(row(page, ARUN)).toBeHidden()
  await page.getByRole("searchbox", { name: "Search candidates" }).fill(ARUN)
  await expect(page.getByRole("region", { name: "Archived matches" }).getByRole("button", { name: ARUN, exact: true })).toBeVisible()
})

test("a CV dropped on the list opens the add form with it", async ({ page }) => {
  await page.goto("/dashboard/candidates")
  await waitForHydration(page, 'input[type="search"][aria-label="Search candidates"]')
  const drag = (type: string) =>
    page.evaluate((type) => {
      const data = new DataTransfer()
      data.items.add(new File(["not a real document"], "cv.pdf", { type: "application/pdf" }))
      window.dispatchEvent(new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true }))
    }, type)
  // A real drag repeats this event many times a second.
  await expect(async () => {
    await drag("dragover")
    await expect(page.getByText("Drop the CV to add the candidate")).toBeVisible({ timeout: 500 })
  }).toPass()
  await shot(page, "10b-drop")
  await drag("drop")
  await page.waitForURL(/\/dashboard\/candidates\/new/)
  await expect(page.locator('input[name="name"]')).toBeVisible()
  // The form has taken the file over and says what is wrong with it.
  await expect(page.getByTestId("drop-to-fill").getByRole("alert")).toContainText("not a PDF")
})

test("statistics page", async ({ page }) => {
  await page.goto("/dashboard/candidates/statistics")
  await expect(page.getByText("Stage-wise counts and conversion")).toBeVisible()
  await shot(page, "11-statistics")
  await page.getByRole("link", { name: "Back to candidates" }).click()
  await expect(row(page, PRIYA)).toBeVisible()
})

test("fits every screen width", async ({ page }) => {
  for (const width of [390, 320, 768, 1024]) {
    await page.setViewportSize({ width, height: 844 })
    await page.goto("/dashboard/candidates")
    await expect(row(page, PRIYA)).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `sideways scroll at ${width}`).toBeLessThanOrEqual(
      0,
    )
    await shot(page, `12-list-${width}`)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await row(page, PRIYA).getByRole("button", { name: PRIYA, exact: true }).click()
  await expect(page.getByRole("dialog").getByRole("tab", { name: "Overview" })).toBeVisible()
  await shot(page, "13-profile-phone")
  await page.goto("/dashboard/candidates/new")
  await waitForHydration(page, 'input[name="name"]')
  await shot(page, "14-add-phone")
})
