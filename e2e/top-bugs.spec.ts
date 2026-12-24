/**
 * Regression tests for the "Meptor MIS Top Bugs" list (2026-12-22). Every step is a real keyboard/mouse action, because
 * several of these bugs only showed with real typing or with in-app navigation (Next keeps visited pages mounted, hidden).
 */
import { expect, test, type Page } from "@playwright/test"
import { signInAsFirstAdmin, waitForHydration } from "./first-admin"

const run = Date.now().toString(36)
const PHONE = { width: 390, height: 844 }
const field = (page: Page, name: string) => page.locator(`[name="${name}"]`).filter({ visible: true }).first()

/** Picks the first option, or the named one. */
async function choose(page: Page, label: string, option?: string) {
  const box = page.getByRole("combobox", { name: label }).filter({ visible: true }).first()
  await box.click()
  const item = page.getByRole("option", option ? { name: option } : {}).filter({ visible: true }).first()
  const text = (await item.innerText()).trim()
  await item.click()
  await expect(box).toContainText(text)
  await expect(page.getByRole("option").filter({ visible: true })).toHaveCount(0)
}
async function openForm(page: Page, path: string) {
  await page.goto(path)
  await waitForHydration(page, 'input[name="name"]')
}
/** Selects whatever is in the field and types over it, like a person correcting a name. */
async function typeOver(page: Page, name: string, text: string) {
  await field(page, name).click()
  await page.keyboard.press("Control+A")
  await page.keyboard.type(text)
}
/** Correct setup data must not depend on the bug under test. */
async function setField(page: Page, name: string, text: string) {
  await expect(async () => {
    await field(page, name).fill(text)
    await expect(field(page, name)).toHaveValue(text, { timeout: 500 })
  }).toPass()
}
async function addLead(page: Page, path: string, name: string, list: RegExp) {
  await openForm(page, path)
  await setField(page, "name", name)
  await choose(page, "Source")
  // The employer form starts at the first stage, under More details.
  if (!path.endsWith("type=employer")) await choose(page, "Stage")
  await page.getByRole("button", { name: /^Save/ }).filter({ visible: true }).first().click()
  await page.waitForURL(list)
  await expect(page.getByRole("dialog").filter({ hasText: name })).toBeVisible()
  await page.keyboard.press("Escape")
}
const figure = async (page: Page, label: RegExp) =>
  Number((await page.locator("main").filter({ visible: true }).last().innerText()).replace(/\s+/g, " ").match(label)?.[1].replace(/,/g, "") ?? NaN)

test.beforeEach(async ({ page }) => {
  await signInAsFirstAdmin(page)
})

for (const size of ["desktop", "phone"] as const) {
  test(`1. the first typed character is kept in every create form (${size})`, async ({ page }) => {
    if (size === "phone") await page.setViewportSize(PHONE)
    for (const path of ["/dashboard/leads/new?type=hr_service", "/dashboard/leads/new?type=employer", "/dashboard/candidates/new", "/dashboard/companies"]) {
      await openForm(page, path)
      await field(page, "name").click()
      await page.keyboard.type("QA-HARK")
      await expect(field(page, "name"), path).toHaveValue("QA-HARK")
    }
    await openForm(page, "/dashboard/leads/new?type=employer")
    await field(page, "positionsRequired").click()
    await page.keyboard.type("300")
    await expect(field(page, "positionsRequired")).toHaveValue("300")
  })
}

test("2. Record payment pre-selects the invoice it was opened from", async ({ page }) => {
  test.setTimeout(300_000)
  await openForm(page, "/dashboard/companies")
  await setField(page, "name", `Payer ${run}`)
  await page.getByRole("button", { name: "Create company" }).click()
  await page.waitForURL(/\/companies\/[0-9a-f-]{36}/)
  await setField(page, "description", "Payroll")
  await page.getByRole("button", { name: "Create enquiry" }).click()
  await page.waitForURL(/\/enquiries\/[0-9a-f-]{36}/)
  await page.getByLabel("Item 1 description").fill("Payroll setup")
  await page.getByLabel("Item 1 unit price").fill("1000")
  await page.getByRole("button", { name: "Save draft quotation" }).click()
  await page.waitForURL(/\/quotations\/[0-9a-f-]{36}/)
  for (const step of ["Mark as sent", "Accept and create work order"]) {
    await page.getByRole("button", { name: step }).click()
    await page.getByRole("button", { name: "Confirm", exact: true }).click()
    if (step === "Mark as sent") await expect(page.getByRole("button", { name: step })).toHaveCount(0)
  }
  await page.waitForURL(/\/work\/[0-9a-f-]{36}/)
  const work = page.url().split("?")[0]
  await choose(page, "Set status", "In Progress")
  await page.getByRole("button", { name: "Save status" }).click()
  await expect(page.locator('input[name="invoiceNumber"]').filter({ visible: true })).toBeVisible()
  const numbers = [`${run}-INV-01`, `${run}-INV-02`]
  for (const n of numbers) {
    await page.goto(work)
    await waitForHydration(page, 'input[name="invoiceNumber"]')
    await setField(page, "invoiceNumber", n)
    await setField(page, "amount", "300")
    await page.getByRole("button", { name: "Issue invoice" }).click()
    await page.waitForURL(/\/invoices\/[0-9a-f-]{36}/)
  }
  await page.goto("/dashboard/invoices")
  for (const n of [numbers[1], numbers[0]]) {
    await page.getByRole("link", { name: n }).filter({ visible: true }).first().click()
    await page.waitForURL(/\/invoices\/[0-9a-f-]{36}/)
    await page.getByRole("link", { name: "Record payment" }).or(page.getByRole("button", { name: "Record payment" })).filter({ visible: true }).first().click()
    await page.waitForURL(/\/payments\/new/)
    await expect(page.getByRole("combobox", { name: "Invoice 1" }).filter({ visible: true })).toContainText(n)
    await page.locator('a[href="/dashboard/invoices"]').filter({ visible: true }).first().click()
    await page.waitForURL(/\/invoices$/)
  }
})

test("3. HR services: Cancel never saves, and is not offered for a record that was just saved", async ({ page }) => {
  const cancelled = `HR Cancelled ${run}`
  const saved = `HR Saved ${run}`
  await openForm(page, "/dashboard/leads/new?type=hr_service")
  await setField(page, "name", cancelled)
  await choose(page, "Source")
  await choose(page, "Stage")
  await page.getByRole("button", { name: "Cancel" }).click()
  await page.getByRole("button", { name: "Leave", exact: true }).click()
  await page.waitForURL(/\/hr-services/)
  await page.goto(`/dashboard/hr-services?scope=all&q=${encodeURIComponent(cancelled)}`)
  await expect(page.getByRole("button", { name: cancelled })).toHaveCount(0)

  // A slow connection: the save has answered, the list page (and its prefetch) has not arrived yet.
  await page.route("**/dashboard/hr-services**", async (route) => {
    await new Promise((r) => setTimeout(r, 8_000))
    await route.continue().catch(() => {})
  })
  await openForm(page, "/dashboard/leads/new?type=hr_service")
  await setField(page, "name", saved)
  await choose(page, "Source")
  await choose(page, "Stage")
  const answered = page.waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/leads/new"))
  await page.getByRole("button", { name: "Save record" }).click()
  await (await answered).finished()
  await page.waitForTimeout(500)
  // One look, not a retry: the page change would hide the buttons and with them the fault.
  expect(new URL(page.url()).pathname).toBe("/dashboard/leads/new")
  expect(await page.getByRole("button", { name: "Cancel" }).filter({ visible: true }).isDisabled()).toBe(true)
  expect(await page.getByRole("button", { name: /Save record|Opening/ }).filter({ visible: true }).isDisabled()).toBe(true)
  await page.waitForURL(/\/hr-services\?/, { timeout: 60_000 })
  await page.unroute("**/dashboard/hr-services**")

  // The next "Add HR service" starts empty instead of holding the record that was just saved.
  await expect(page.getByRole("dialog").filter({ hasText: saved })).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await page.getByRole("button", { name: "Add HR service" }).or(page.getByRole("link", { name: "Add HR service" })).filter({ visible: true }).first().click()
  await page.waitForURL(/\/leads\/new/)
  await expect(field(page, "name")).toHaveValue("")
})

test("4. an archived candidate is not in the list or its count, only under Archived matches", async ({ page }) => {
  const name = `Archive Me ${run}`
  await addLead(page, "/dashboard/candidates/new", name, /\/candidates\?/)
  await page.goto(`/dashboard/candidates?scope=all&q=${encodeURIComponent(name)}`)
  await expect(page.getByText("Showing 1–1 of 1")).toBeVisible()
  await page.getByRole("button", { name, exact: true }).click()
  await page.getByRole("button", { name: "More actions" }).click()
  await page.getByRole("menuitem", { name: "Archive candidate" }).click()
  await page.getByLabel("Reason (required)").fill("Test archive")
  await page.getByRole("button", { name: "Archive candidate" }).click()
  await expect(page.getByText("Candidate archived.")).toBeVisible()
  await page.goto(`/dashboard/candidates?scope=all&q=${encodeURIComponent(name)}`)
  await expect(page.getByText("No candidates found").filter({ visible: true })).toBeVisible()
  await expect(page.getByText(/Showing 1–1 of 0/)).toHaveCount(0)
  const archived = page.getByRole("region", { name: "Archived matches" })
  await expect(archived.getByRole("button", { name, exact: true })).toBeVisible()
})

test("5. Branding: Save works after a change, a refused logo and an invalid website", async ({ page }) => {
  await page.goto("/dashboard/admin/settings/branding")
  const save = page.getByRole("button", { name: "Save changes" })
  await waitForHydration(page, 'input[aria-label="Logo file"]')
  await page.getByLabel("Logo file").setInputFiles({ name: "logo.svg", mimeType: "image/svg+xml", buffer: Buffer.from("<svg/>") })
  await expect(page.getByText(/The logo must be/)).toBeVisible()
  await page.getByLabel("Tagline").fill(`Tag ${run}`)
  await expect(save).toBeEnabled()
  await page.getByLabel("Website").fill("meptor.com")
  await save.click()
  await expect(page.getByText("Fix the highlighted fields first.")).toBeVisible()
  await expect(page.getByLabel("Website")).toBeFocused()
  await page.getByLabel("Website").fill("https://meptor.com")
  await save.click()
  await expect(page.getByText("Branding saved.")).toBeVisible()
  // A page opened within 2 s of the save may still show the earlier settings (org-render-context.ts).
  await expect(async () => {
    await page.reload()
    await expect(page.getByLabel("Tagline")).toHaveValue(`Tag ${run}`, { timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
})

test("6. typing over a name replaces it (candidate and employer)", async ({ page }) => {
  for (const [path, list] of [
    ["/dashboard/candidates/new", "candidates"],
    ["/dashboard/leads/new?type=employer", "employers"],
  ] as const) {
    const before = `Lead 1 ${list} ${run}`
    const after = `QA-HARK ${list} ${run}`
    await addLead(page, path, before, new RegExp(`/${list}\\?`))
    await page.goto(`/dashboard/${list}?scope=all&q=${encodeURIComponent(before)}`)
    await page.getByRole("button", { name: before, exact: true }).filter({ visible: true }).first().click()
    await page.getByRole("dialog").getByRole("button", { name: "Edit", exact: true }).click()
    await expect(field(page, "name")).toHaveValue(before)
    await typeOver(page, "name", after)
    await expect(field(page, "name")).toHaveValue(after)
    await page.getByRole("button", { name: "Save changes" }).click()
    await expect(page.getByText("Changes saved.")).toBeVisible()
    await page.goto(`/dashboard/${list}?scope=all&q=${encodeURIComponent(after)}`)
    await expect(page.getByRole("button", { name: after, exact: true }).filter({ visible: true })).toBeVisible()
  }
})

test("7. KPIs are current after Back, and the list shows everyone whatever the period", async ({ page, browser }) => {
  test.setTimeout(240_000)
  await addLead(page, "/dashboard/candidates/new", `Kpi One ${run}`, /\/candidates\?/)
  await page.goto("/dashboard/candidates/statistics")
  const total = /Total enquiries (\d[\d,]*)/i
  await expect.poll(() => figure(page, total)).toBeGreaterThan(0)
  const before = await figure(page, total)
  await page.locator('a[href="/dashboard"]').filter({ visible: true }).first().click()
  await page.waitForURL(/\/dashboard$/)

  const other = await browser.newContext({ baseURL: new URL(page.url()).origin })
  const colleague = await other.newPage()
  await signInAsFirstAdmin(colleague)
  await addLead(colleague, "/dashboard/candidates/new", `Kpi Two ${run}`, /\/candidates\?/)

  await page.goBack()
  await expect.poll(() => figure(page, total), { timeout: 15_000 }).toBe(before + 1)

  // Enquired long before the period: in the list, which is not limited to one.
  await openForm(colleague, "/dashboard/candidates/new")
  await setField(colleague, "name", `Kpi Old ${run}`)
  await choose(colleague, "Source")
  await choose(colleague, "Stage")
  await colleague.getByText("More details").click()
  const date = colleague.locator('[data-form-field="enquiryDate"] input:not([type=hidden])').first()
  await date.click()
  await colleague.keyboard.press("Control+A")
  await colleague.keyboard.type("15/02/2025")
  await colleague.keyboard.press("Tab")
  await colleague.getByRole("button", { name: /^Save/ }).filter({ visible: true }).first().click()
  await colleague.waitForURL(/\/candidates\?/)
  await colleague.goto(`/dashboard/candidates?q=${encodeURIComponent(`Kpi Old ${run}`)}`)
  await expect(colleague.getByRole("button", { name: `Kpi Old ${run}`, exact: true })).toBeVisible()
  await other.close()
})

test("8. the same company is not saved twice without a confirmation", async ({ page }) => {
  const make = async (name: string) => {
    await openForm(page, "/dashboard/companies")
    await setField(page, "name", name)
    await page.getByRole("button", { name: "Create company" }).click()
  }
  await make(`Hark Traders ${run}`)
  await page.waitForURL(/\/companies\/[0-9a-f-]{36}/)
  for (const same of [`HARK  TRADERS ${run}`, `Hark Traders ${run} Pvt. Ltd.`]) {
    await make(same)
    await expect(page.getByText("possible duplicate company").first()).toBeVisible()
    await expect(field(page, "name")).toHaveValue(same)
    expect(new URL(page.url()).pathname).toBe("/dashboard/companies")
  }
  await page.getByText("This is a different company — create it anyway").click()
  await page.getByRole("button", { name: "Create company" }).click()
  await page.waitForURL(/\/companies\/[0-9a-f-]{36}/)
})

test("QA report: a negative amount is refused, and an edited record is not closed without asking", async ({ page }) => {
  await page.goto("/dashboard/income")
  await page.getByRole("button", { name: "Add income record" }).click()
  await field(page, "amount").click()
  await page.keyboard.type("-1")
  await page.keyboard.press("Tab")
  await expect(field(page, "amount")).toHaveValue("-1")
  await expect(page.getByText("Enter an amount above 0.")).toBeVisible()

  const name = `Keep Me ${run}`
  await addLead(page, "/dashboard/candidates/new", name, /\/candidates\?/)
  await page.goto(`/dashboard/candidates?scope=all&q=${encodeURIComponent(name)}`)
  const row = page.getByRole("button", { name, exact: true })
  const edit = page.getByRole("dialog").getByRole("button", { name: "Edit", exact: true })
  await row.click()
  await edit.click()
  await typeOver(page, "name", "Half typed")
  await page.keyboard.press("Escape")
  await expect(page.getByText("You have unsaved changes.")).toBeVisible()
  await page.getByRole("button", { name: "Keep editing" }).click()
  await expect(page.getByRole("alertdialog")).toHaveCount(0)
  await expect(field(page, "name")).toHaveValue("Half typed")
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click()
  await page.getByRole("button", { name: "Leave", exact: true }).click()
  await expect(page.getByRole("alertdialog")).toHaveCount(0)
  // Back to the details; nothing changed since, so the form closes without a question.
  await edit.click()
  await expect(field(page, "name")).toHaveValue(name)
  await page.keyboard.press("Escape")
  await expect(page.getByRole("dialog")).toHaveCount(0)
})
