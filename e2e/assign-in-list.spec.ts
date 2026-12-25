import { expect, test } from "@playwright/test"
import { signInAsFirstAdmin, waitForHydration } from "./first-admin"

/** "Assigned to" on a row of the list: pick a name and it is saved, without opening the record. */
test("assign a candidate from the list, and take it back", async ({ page }) => {
  const run = Date.now().toString().slice(-7)
  const name = `Assign Me ${run}`
  await signInAsFirstAdmin(page)
  await page.goto("/dashboard/candidates/new")
  await waitForHydration(page, 'input[name="name"]')
  await page.getByLabel(/Candidate name/).fill(name)
  await page.locator('input[name="phone"]').fill(`98${run}3`)
  await page.getByRole("combobox", { name: "Lead source" }).click()
  await page.getByRole("option").nth(1).click()
  await page.getByRole("button", { name: "Save candidate" }).click()
  await page.waitForURL(/\/dashboard\/candidates\?.*lead=/)
  await page.goto("/dashboard/candidates")

  const cell = page.getByRole("combobox", { name: `Assign ${name}.` })
  const choose = async (index: number) => {
    await cell.click()
    const option = page.getByRole("option").nth(index)
    const text = (await option.innerText()).trim()
    if (process.env.ASSIGN_SHOT) await page.screenshot({ path: `${process.env.ASSIGN_SHOT}-${index}.png` })
    await option.click()
    return text
  }
  // A new record starts with the person who added it.
  expect(await choose(0)).toBe("Not assigned")
  await expect(page.getByText(`${name} is not assigned to anyone now.`)).toBeVisible()
  await expect(cell).toHaveText("Not assigned")
  const person = await choose(1)
  await expect(page.getByText(`${name} assigned to ${person}.`)).toBeVisible()
  // Only the list was used: the record did not open.
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await page.reload()
  await expect(cell).toHaveText(person)
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(cell).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  if (process.env.ASSIGN_SHOT) await page.screenshot({ path: `${process.env.ASSIGN_SHOT}-phone.png`, fullPage: true })
})
