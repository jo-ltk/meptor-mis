/** Excel import as a person uses it: one workbook with several lists, one unclear list, the same file twice, a phone. */
import { expect, test, type Page } from "@playwright/test"
import ExcelJS from "exceljs"
import { signInAsFirstAdmin, waitForHydration } from "./first-admin"

const run = Date.now()
const phone = (i: number) => `9${String(run + i).slice(-9)}`

async function workbook(sheets: Record<string, (string | number)[][]>) {
  const wb = new ExcelJS.Workbook()
  for (const [name, rows] of Object.entries(sheets)) wb.addWorksheet(name).addRows(rows)
  return Buffer.from(await wb.xlsx.writeBuffer())
}
async function choose(page: Page, buffer: Buffer, name = "december.xlsx") {
  await page.goto("/dashboard/imports")
  await waitForHydration(page, "#file")
  await page.setInputFiles("#file", { name, mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer })
}
const shot = (page: Page, name: string) => page.screenshot({ path: `test-results/imports/${name}.png`, fullPage: true })

test.beforeEach(async ({ page }) => {
  await signInAsFirstAdmin(page)
})

test("a workbook with several lists goes to the right sections, once", async ({ page }) => {
  const file = await workbook({
    People: [
      ["Meptor walk-ins", "December"],
      ["Sl No", "Name", "Contact Number", "Position", "Location"],
      [1, `Asha ${run}`, phone(1), "Nurse", "Kochi"],
      [2, `Binu ${run}`, phone(2), "Driver", "Thrissur"],
      [3, "", phone(3), "Cook", "Kollam"],
    ],
    Business: [
      ["Client Name", "Contact Person", "Phone", "Requirement"],
      [`Blue Shop ${run}`, "Mia", phone(4), "Website"],
    ],
    Notes: [],
  })
  await choose(page, file)
  await expect(page.getByText("2 new candidates")).toBeVisible({ timeout: 60_000 })
  await expect(page.getByText("1 new business enquiry")).toBeVisible()
  await expect(page.getByText("1 to fix")).toBeVisible()
  await shot(page, "look")
  await page.getByRole("button", { name: "Add 3 records" }).click()
  await expect(page.getByText("All done!")).toBeVisible({ timeout: 60_000 })
  await expect(page.getByText("2 candidates added")).toBeVisible()
  await expect(page.getByText("1 to fix")).toBeVisible()
  await expect(page.getByText("1 business enquiry added")).toBeVisible()
  await shot(page, "done")
  await page.getByRole("button", { name: "See Business Development" }).click()
  await expect(page.getByText(`Blue Shop ${run}`).filter({ visible: true }).first()).toBeVisible({ timeout: 60_000 })

  // The same file again: nothing to add, and no button that would.
  await choose(page, file)
  await expect(page.getByText("Everyone here is already in the MIS")).toHaveCount(2, { timeout: 60_000 })
  await expect(page.getByRole("button", { name: /^Add \d/ })).toHaveCount(0)
  // One of them can still be added on purpose.
  await page.getByText("Already in the MIS (2)").click()
  await page.getByRole("button", { name: `Add Asha ${run}` }).click()
  await expect(page.getByRole("button", { name: "Add 1 record", exact: true })).toBeVisible()
  await shot(page, "again")
})

test("an unclear list asks simple questions, also on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await choose(
    page,
    await workbook({
      List: [
        ["Foo", "Bar"],
        [`Cini ${run}`, phone(5)],
        [`Dev ${run}`, phone(6)],
      ],
    }),
    "unclear.xlsx",
  )
  await expect(page.getByText("What is in this list?")).toBeVisible({ timeout: 60_000 })
  await shot(page, "question-type")
  await page.getByRole("button", { name: "People looking for a job" }).click()
  await expect(page.getByText("Tap the person's name")).toBeVisible({ timeout: 60_000 })
  await shot(page, "question-name")
  await page.getByRole("button", { name: `Cini ${run}` }).click()
  await expect(page.getByText("2 new candidates")).toBeVisible({ timeout: 60_000 })
  await expect(page.getByText(phone(5))).toBeVisible()
  await shot(page, "look-phone")
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.getByRole("button", { name: "Something in the wrong place?" }).click()
  await expect(page.getByText("Where does each column go?")).toBeVisible()
  await shot(page, "columns-phone")
  await page.getByRole("button", { name: "Check again" }).click()
  await page.getByRole("button", { name: "Add 2 candidates" }).click()
  await expect(page.getByText("All done!")).toBeVisible({ timeout: 60_000 })
})

test("a file that cannot be read says so and lets you try another", async ({ page }) => {
  await choose(page, Buffer.from("not a workbook"), "broken.xlsx")
  await expect(page.getByText("not a valid Excel workbook")).toBeVisible({ timeout: 60_000 })
  await expect(page.getByText("Drop your Excel here")).toBeVisible()
})

test("dragging a file shows where to drop it and whether it works", async ({ page }) => {
  await page.goto("/dashboard/imports")
  await waitForHydration(page, "#file")
  const drag = (event: string, name: string, type: string) =>
    page.evaluate(
      ([event, name, type]) => {
        const data = new DataTransfer()
        data.items.add(new File(["Name,Phone\nAsha,9876500001"], name, { type }))
        // On the page itself, not on the box: the box must light up before the pointer reaches it.
        const e = new DragEvent(event, { dataTransfer: data, bubbles: true, cancelable: true })
        document.body.dispatchEvent(e)
        return e.defaultPrevented
      },
      [event, name, type],
    )
  const overlay = page.locator('label[for="file"] [data-slot="file-drop-cover"]')

  await drag("dragover", "leads.csv", "text/csv")
  await expect(overlay).toContainText("Drop it here")
  const [cover, box] = await Promise.all([overlay.boundingBox(), page.locator('label[for="file"]').boundingBox()])
  expect(cover!.height).toBeLessThanOrEqual(box!.height + 4)
  await page.waitForTimeout(400)
  await page.screenshot({ path: "test-results/imports/drag-ok.png" })

  await drag("dragover", "cv.pdf", "application/pdf")
  await expect(overlay).toContainText("This looks like a PDF")
  await page.waitForTimeout(400)
  await page.screenshot({ path: "test-results/imports/drag-wrong.png" })

  await drag("dragleave", "cv.pdf", "application/pdf")
  await expect(overlay).toHaveCount(0)
  await shot(page, "drag-idle")

  expect(await drag("drop", "old.xls", "application/vnd.ms-excel")).toBe(true)
  await expect(page.getByText("older or macro Excel file")).toBeVisible()

  await drag("drop", "leads.csv", "text/csv")
  await expect(page.getByText("Drop your Excel here")).toHaveCount(0)
  await expect(page.getByText("older or macro Excel file")).toHaveCount(0)
})
