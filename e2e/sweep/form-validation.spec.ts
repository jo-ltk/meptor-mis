import { expect, test, type Page } from "@playwright/test"
import { signInAsFirstAdmin, waitForHydration } from "../first-admin"

const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10)

async function open(page: Page, path: string, firstInput: string) {
  await page.goto(path)
  await waitForHydration(page, firstInput)
}

test("candidate form: messages appear before Save", async ({ page }) => {
  await signInAsFirstAdmin(page)
  await open(page, "/dashboard/candidates/new", 'input[name="name"]')

  // 1. leave the required name empty -> message on blur, no Save
  const name = page.locator('input[name="name"]')
  await name.click()
  await page.keyboard.press("Tab")
  await expect(page.locator("main").getByText("Enter the candidate's name.").first()).toBeVisible({ timeout: 10_000 })

  // 2. letters never enter the phone field
  const phone = page.locator('input[name="phone"]')
  await phone.pressSequentially("abc123")
  await expect(phone).toHaveValue("123")

  // 3. short phone -> live message after a pause
  await expect(
    page
      .locator("main")
      .getByText(/Enter a valid phone number/)
      .first(),
  ).toBeVisible({ timeout: 3000 })

  // 4. bad email -> message after typing, before leaving
  const email = page.locator('input[name="email"]')
  await email.pressSequentially("abc")
  await expect(
    page
      .locator("main")
      .getByText(/Enter a valid email address/)
      .first(),
  ).toBeVisible({ timeout: 3000 })
  await email.fill("a@b.co")
  await expect(
    page
      .locator("main")
      .getByText(/Enter a valid email address/)
      .first(),
  ).toHaveCount(0, { timeout: 3000 })

  // 5. required dropdown skipped -> message after opening and closing it
  const source = page.getByRole("combobox", { name: /Lead source/ })
  await source.click()
  await page.keyboard.press("Escape")
  await expect(
    page
      .locator("main")
      .getByText(/Choose where this candidate came from/)
      .first(),
  ).toBeVisible()

  // 6. Save with problems: stays on the page, no network redirect
  await page.getByRole("button", { name: "Save candidate" }).click()
  await expect(page).toHaveURL(/candidates\/new/)
  await expect(page.locator("main").getByText("Choose the candidate's current stage.").first()).toBeVisible()
  await page.screenshot({ path: "test-results/candidate-validation.png", fullPage: true })
})

test("candidate form: valid input saves and leaves the page", async ({ page }) => {
  await signInAsFirstAdmin(page)
  await open(page, "/dashboard/candidates/new", 'input[name="name"]')
  await page.locator('input[name="name"]').fill(`Valid ${Date.now()}`)
  await page.getByRole("combobox", { name: /Lead source/ }).click()
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("Enter")
  await page.getByRole("combobox", { name: /Current stage/ }).click()
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("Enter")
  await page.getByRole("button", { name: "Save candidate" }).click()
  await page.waitForURL(/candidates\?scope=all&lead=/, { timeout: 150_000, waitUntil: "commit" })
})

test("company form: required name and phone/email messages before Save", async ({ page }) => {
  await signInAsFirstAdmin(page)
  await page.goto("/dashboard/companies")
  const name = page.locator('input[name="name"]').first()
  await name.waitFor({ timeout: 120_000 })
  await waitForHydration(page, 'input[name="name"]')
  await name.click()
  await page.keyboard.press("Tab")
  await expect(
    page
      .locator("main")
      .getByText(/Company name is required/)
      .first(),
  ).toBeVisible({ timeout: 10_000 })
  await page.locator('input[name="email"]').first().pressSequentially("nope")
  await expect(
    page
      .locator("main")
      .getByText(/Enter a valid email address/)
      .first(),
  ).toBeVisible({ timeout: 3000 })
  await page.screenshot({ path: "test-results/company-validation.png", fullPage: true })
})

void today
