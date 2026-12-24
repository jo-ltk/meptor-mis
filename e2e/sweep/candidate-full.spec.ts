import { expect, test } from "@playwright/test"
import { signInAsFirstAdmin } from "../first-admin"

test("candidate with every field filled (incl. all milestone dates) saves", async ({ page }) => {
  await signInAsFirstAdmin(page)
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10)
  const stamp = Date.now()
  await page.goto("/dashboard/candidates/new")
  await page.getByLabel(/Candidate name/).fill(`Full ${stamp}`)
  await page.getByRole("combobox", { name: "Lead source" }).click()
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("Enter")
  await page.getByRole("combobox", { name: "Current stage" }).click()
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("Enter")
  await page.locator('input[name="phone"]').fill(`98${String(stamp).slice(-8)}`)
  await page.getByText("More details").click()
  await page.getByText("Important dates").click()
  await page.locator('input[name="email"]').fill(`full-${stamp}@example.test`)
  await page.locator('input[name="jobRole"]').fill("Staff nurse")
  await page.locator('input[name="location"]').fill("Bangalore, Karnataka")
  await page.locator('input[name="assignedTo"]').fill("Recruiter A")
  const day = String(Number(today.slice(8, 10)))
  for (const k of ["cv_shared_date", "interview_date", "selection_date", "joining_date"]) {
    await page.locator(`input[name="date_${k}"]`).locator("..").getByRole("button").click()
    await page.getByRole("gridcell", { name: day }).first().click()
  }
  await page.locator('textarea[name="notes"]').fill("Filled every field")
  await page.getByRole("button", { name: "Save candidate" }).click()
  await page.waitForURL(/candidates\?scope=all&lead=/, { timeout: 45_000 }).catch(() => {})
  await expect(page.getByText("Something went wrong")).toHaveCount(0)
  expect(page.url()).toMatch(/candidates\?scope=all&lead=/)
})
