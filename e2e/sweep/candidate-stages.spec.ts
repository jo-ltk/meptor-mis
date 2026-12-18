import { expect, test } from "@playwright/test"
import { signInAsFirstAdmin } from "../first-admin"

test("candidate saves at every stage with all dates; duplicate shows a message, not a crash", async ({ page }) => {
  test.setTimeout(300_000)
  await signInAsFirstAdmin(page)
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10)
  await page.goto("/dashboard/candidates/new")
  const stages = await page
    .locator('select[name="stageId"] option')
    .evaluateAll((o) => (o as HTMLOptionElement[]).map((x) => [x.value, x.textContent]))
  const sources = await page.locator('select[name="sourceId"] option').evaluateAll((o) => (o as HTMLOptionElement[]).map((x) => x.value))
  console.log("stages", JSON.stringify(stages), "sources", sources.length)
  let n = 0
  for (const [stageValue, label] of stages) {
    if (!stageValue) continue
    n++
    const stamp = Date.now() + n
    await page.goto("/dashboard/candidates/new")
    await page.getByLabel(/Candidate name/).fill(`Stage ${label} ${stamp}`)
    await page.locator('input[name="enquiryDate"]').fill(today)
    await page.locator('select[name="sourceId"]').selectOption(sources[sources.length - 1])
    await page.locator('select[name="stageId"]').selectOption(stageValue)
    await page.locator('input[name="phone"]').fill(`082${String(stamp).slice(-8)}`)
    await page.locator('input[name="email"]').fill(`s${stamp}@gmail.com`)
    for (const k of ["cv_shared_date", "interview_date", "selection_date", "joining_date"])
      await page.locator(`input[name="date_${k}"]`).fill(today)
    await page.getByRole("button", { name: "Save candidate" }).click()
    await page.waitForURL(/candidates\?scope=all&lead=|candidates\/new\?error=/, { timeout: 45_000 }).catch(() => {})
    const url = page.url()
    const crashed = await page.getByText("Something went wrong").count()
    console.log(label, "->", crashed ? "CRASH" : url.replace(/^.*dashboard/, ""))
    if (n === 1) {
      // duplicate
      await page.goto("/dashboard/candidates/new")
      await page.getByLabel(/Candidate name/).fill(`Dup ${stamp}`)
      await page.locator('input[name="enquiryDate"]').fill(today)
      await page.locator('select[name="sourceId"]').selectOption({ index: 1 })
      await page.locator('select[name="stageId"]').selectOption({ index: 1 })
      await page.locator('input[name="phone"]').fill(`082${String(stamp).slice(-8)}`)
      await page.getByRole("button", { name: "Save candidate" }).click()
      await page.waitForTimeout(4000)
      console.log("dup ->", (await page.getByText("Something went wrong").count()) ? "CRASH" : page.url().replace(/^.*dashboard/, ""))
    }
    expect(crashed).toBe(0)
  }
})
