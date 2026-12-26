import { expect, test } from "@playwright/test"
import { signInAsFirstAdmin, waitForHydration } from "../first-admin"

test("candidate create, update, stale-version refusal, archive and restore", async ({ page }) => {
  await signInAsFirstAdmin(page)
  const stamp = Date.now()
  const name = `QA Candidate ${stamp}`
  await page.goto("/dashboard/candidates/new")
  await page.getByLabel(/Candidate name/).fill(name)
  const source = page.getByRole("combobox", { name: "Lead source" })
  await source.click()
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("Enter")
  const stage = page.getByRole("combobox", { name: "Current stage" })
  await stage.click()
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("Enter")
  await page.locator('input[name="phone"]').fill(`97${String(stamp).slice(-8)}`)
  await page.getByText("More details").click()
  await page.locator('input[name="email"]').fill(`qa-${stamp}@example.test`)
  await page.getByRole("button", { name: "Save candidate" }).click()
  await page.waitForURL(/\/dashboard\/candidates\?scope=all&lead=/, { timeout: 45_000 })
  const leadId = new URL(page.url()).searchParams.get("lead")
  if (!leadId) throw new Error("Candidate save did not return the new lead id.")

  // The post-create URL includes ?lead=<id>, so the detail sheet opens directly.
  const openEdit = async () => {
    await page.getByRole("dialog").getByRole("button", { name: "More actions" }).click()
    await page.getByRole("menuitem", { name: "Edit", exact: true }).click()
  }
  await openEdit()
  const edit = page.getByRole("dialog").locator("form").first()
  await expect(edit).toBeVisible({ timeout: 30_000 })
  const staleVersion = await edit.locator('[name="version"]').inputValue()
  await edit.locator('input[name="name"]').fill(`${name} Updated`)
  await page.getByRole("button", { name: "Save changes" }).click()
  await expect(page.getByText("Changes saved.")).toBeVisible()

  // Leave the auto-open detail URL and confirm the persisted value on the list.
  await page.goto("/dashboard/candidates?scope=all")
  await expect(page.getByRole("button", { name: `${name} Updated`, exact: true })).toBeVisible({ timeout: 30_000 })
  await page.goto(`/dashboard/candidates?scope=all&lead=${leadId}`)

  await openEdit()
  const staleEdit = page.getByRole("dialog").locator("form").first()
  await expect(staleEdit).toBeVisible()
  await staleEdit.locator('[name="version"]').evaluate((el, value) => {
    ;(el as HTMLInputElement).value = value
  }, staleVersion)
  await staleEdit.locator('input[name="name"]').fill(`${name} Stale`)
  await page.getByRole("button", { name: "Save changes" }).click()
  await expect(page.getByText(/Someone else changed this record/)).toBeVisible()

  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click()
  await page.getByRole("button", { name: "Leave", exact: true }).click()
  await expect(page.getByRole("alertdialog")).toHaveCount(0)
  await page.getByRole("button", { name: "More actions" }).click()
  await page.getByRole("menuitem", { name: "Archive candidate" }).click()
  const confirm = page.getByRole("alertdialog")
  await confirm.getByLabel(/Reason/).fill("QA archive and restore check")
  await confirm.getByRole("button", { name: "Archive candidate" }).click()
  await expect(page.getByText("Candidate archived.")).toBeVisible()

  await page.goto("/dashboard/admin/archived")
  const archivedRow = page.getByRole("row").filter({ hasText: `${name} Updated` })
  await expect(archivedRow).toBeVisible()
  // A click before the page is interactive does nothing.
  await waitForHydration(page, `button[aria-label="Restore ${name} Updated"]`)
  await archivedRow.getByRole("button", { name: `Restore ${name} Updated` }).click()
  await page.getByRole("alertdialog").getByRole("button", { name: "Restore record" }).click()
  await expect(page.getByText("Record restored.")).toBeVisible()
  await page.goto("/dashboard/candidates?scope=all")
  await expect(page.getByRole("button", { name: `${name} Updated`, exact: true })).toBeVisible()
})
