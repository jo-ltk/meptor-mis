import { readFileSync } from "node:fs"
import { expect, test, type Page } from "@playwright/test"
import { acceptAndStart, makeQuotation, newCompany, newEnquiryHere, nextStep, popup, saveQuotation } from "./bd-steps"
import { signInAsFirstAdmin } from "./first-admin"

/** "Download PDF" shows the file first, and the file saved is the very one shown. */
async function previewThenDownload(page: Page, kind: "quotation" | "invoice") {
  let downloads = 0
  const count = () => downloads++
  page.on("download", count)
  const answered = page.waitForResponse((r) => r.url().includes("/pdf?inline=1"))
  await page.getByTestId(`${kind}-download-pdf`).click()
  const shown = await (await answered).body()
  await expect(popup(page).getByRole("img", { name: /^Page 1 of / })).toBeVisible()
  expect(downloads).toBe(0)
  if (process.env.PDF_SHOTS) await page.screenshot({ path: `${process.env.PDF_SHOTS}/${kind}.png` })

  const saving = page.waitForEvent("download")
  await popup(page).getByRole("button", { name: "Download PDF" }).click()
  const file = await saving
  expect(file.suggestedFilename()).toMatch(/\.pdf$/)
  expect(readFileSync(await file.path()).equals(shown)).toBe(true)

  await popup(page).getByRole("button", { name: "Close" }).last().click()
  await expect(popup(page)).toBeHidden()
  page.off("download", count)
}

test("quotation and invoice PDFs are previewed, then downloaded unchanged", async ({ page }) => {
  await signInAsFirstAdmin(page)
  await newCompany(page, `Preview Co ${Date.now().toString().slice(-6)}`)
  await newEnquiryHere(page, "Payroll setup")
  await makeQuotation(page, [{ description: "Payroll setup", price: "10000.50" }])
  await saveQuotation(page)
  const quotation = page.url()
  await previewThenDownload(page, "quotation")

  await acceptAndStart(page)
  await nextStep(page, "Work is done").click()
  await popup(page).getByRole("button", { name: "Done, now make the invoice" }).click()
  await popup(page).getByRole("button", { name: "Create invoice" }).click()
  await page.waitForURL(/\/invoices\/[0-9a-f-]{36}/)
  await previewThenDownload(page, "invoice")
  expect(page.url()).not.toBe(quotation)
})
