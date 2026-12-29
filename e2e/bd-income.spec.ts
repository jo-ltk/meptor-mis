import { expect, test, type Page } from "@playwright/test"
import { popup } from "./bd-steps"
import { signInAsFirstAdmin, waitForHydration } from "./first-admin"

/** One deal from the first message to the money, using only the big buttons, then the same on the board and the income page. */
test.describe.configure({ mode: "serial" })

const run = process.env.BD_RUN || Date.now().toString().slice(-7)
const CLIENT = `Backwater Foods ${run}`
const SECOND = `Hilltop Clinic ${run}`
const shot = (page: Page, name: string) =>
  process.env.BD_SHOTS ? page.screenshot({ path: `${process.env.BD_SHOTS}/${name}.png`, fullPage: true }) : undefined

async function open(page: Page, path: string) {
  await page.goto(path)
  await waitForHydration(page, "main button")
}
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)

test.beforeEach(async ({ page }) => {
  await signInAsFirstAdmin(page)
})

test("a pasted message becomes an enquiry with its company", async ({ page }) => {
  await open(page, "/dashboard/business-development")
  await shot(page, "01-board-empty")
  await page.getByRole("button", { name: "New enquiry" }).first().click()
  await popup(page)
    .getByLabel(/Or paste the WhatsApp message/)
    .fill(`Hello, this is Nila from ${CLIENT}.\nWe need payroll setup for 40 staff.\nCall me on 98470 ${run.slice(0, 5)}\nnila${run}@example.com`)
  await expect(popup(page).getByLabel("Phone")).not.toHaveValue("")
  await expect(popup(page).getByLabel("What do they need?")).not.toHaveValue("")
  await popup(page).locator('input[name="company"]').fill(CLIENT)
  await shot(page, "02-enquiry-popup")
  await popup(page).getByRole("button", { name: "Save enquiry" }).click()
  await page.waitForURL(/\/enquiries\/[0-9a-f-]{36}/)
  await expect(page.getByRole("heading", { name: CLIENT, level: 1 })).toBeVisible()
  await expect(page.getByText("We need payroll setup for 40 staff.", { exact: true })).toBeVisible()
  await shot(page, "03-enquiry")
})

test("quotation, yes, work, invoice and payment, each from the next button", async ({ page }) => {
  await open(page, "/dashboard/enquiries")
  await shot(page, "04-enquiries")
  await page.getByRole("button", { name: `Make quotation: ${CLIENT}` }).click()
  await expect(popup(page).getByLabel("Item 1 description")).toHaveValue("Payroll setup for 40 staff")
  await popup(page).getByLabel("Item 1 unit price").fill("25000")
  await shot(page, "05-quotation-popup")
  await popup(page).getByRole("button", { name: "Save quotation" }).click()
  await page.waitForURL(/\/quotations\/[0-9a-f-]{36}/)
  await shot(page, "06-quotation")
  await page.getByRole("button", { name: /^Mark as sent/ }).first().click()
  await page.getByRole("alertdialog").getByRole("button").last().click()
  await page.getByRole("button", { name: /^Client said yes/ }).first().click()
  await popup(page).getByRole("button", { name: "Yes, start the work order" }).click()
  await page.waitForURL(/\/work\/[0-9a-f-]{36}/)
  await page.getByRole("button", { name: /^Start work/ }).first().click()
  await popup(page).getByRole("button", { name: "Start work" }).click()
  await page.getByRole("button", { name: /^Work is done/ }).first().click()
  await shot(page, "07-work-done-popup")
  await popup(page).getByRole("button", { name: "Done, now make the invoice" }).click()

  await expect(popup(page).getByRole("heading", { name: "Create invoice" })).toBeVisible()
  await expect(popup(page).getByLabel(/^Amount/)).toHaveValue("25000.00")
  await expect(popup(page).getByLabel("Invoice number")).not.toHaveValue("")
  await shot(page, "08-invoice-popup")
  await popup(page).getByRole("button", { name: "Create invoice" }).click()
  await page.waitForURL(/\/invoices\/[0-9a-f-]{36}/)
  await expect(page.getByTestId("invoice-outstanding")).toHaveText("₹25,000.00")
  await shot(page, "09-invoice")

  await page.getByRole("button", { name: /^Record payment:/ }).first().click()
  await expect(popup(page).getByLabel("Amount received")).toHaveValue("25000.00")
  await popup(page)
    .getByLabel(/Or paste the bank SMS/)
    .fill("Rs.10000.00 credited to a/c XX1234 by UPI Ref 512345678901")
  await expect(popup(page).getByLabel("Amount received")).toHaveValue("10000.00")
  await expect(popup(page).getByRole("region", { name: "Where this money goes" })).toContainText("₹15,000.00 still to pay")
  await shot(page, "10-payment-popup")
  await popup(page).getByRole("button", { name: "Record payment" }).click()
  await expect(popup(page)).toBeHidden()
  await expect(page.getByTestId("invoice-outstanding")).toHaveText("₹15,000.00")

  await page.getByRole("button", { name: /^Record payment:/ }).first().click()
  await expect(popup(page).getByLabel("Amount received")).toHaveValue("15000.00")
  await popup(page).getByRole("button", { name: "Record payment" }).click()
  await expect(popup(page)).toBeHidden()
  await expect(page.getByTestId("invoice-outstanding")).toHaveText("₹0.00")
  await shot(page, "11-invoice-paid")
})

test("dragging a card on the board does the next step", async ({ page }) => {
  await open(page, "/dashboard/enquiries?intent=enquiry")
  await expect(popup(page).getByRole("heading", { name: "New enquiry" })).toBeVisible()
  await expect(page).not.toHaveURL(/intent=/)
  await popup(page).locator('input[name="company"]').fill(SECOND)
  await popup(page).getByLabel("What do they need?").fill("Two nurses by Friday")
  await popup(page).getByRole("button", { name: "Save enquiry" }).click()
  await page.waitForURL(/\/enquiries\/[0-9a-f-]{36}/)

  await open(page, "/dashboard/business-development")
  const column = (name: string) => page.getByRole("region", { name, exact: true })
  async function drag(from: string, to: string) {
    const card = column(from).getByRole("listitem").filter({ hasText: SECOND })
    await expect(card).toBeVisible()
    const a = (await card.boundingBox())!
    const b = (await column(to).boundingBox())!
    await page.mouse.move(a.x + 40, a.y + 20)
    await page.mouse.down()
    await page.mouse.move(a.x + 80, a.y + 30, { steps: 4 })
    await page.mouse.move(b.x + b.width / 2, b.y + 60, { steps: 10 })
    if (from === "To quote") await shot(page, "12-board-drag")
    await page.mouse.up()
  }
  await drag("To quote", "Waiting for yes")
  await popup(page).getByLabel("Item 1 unit price").fill("8000")
  await popup(page).getByRole("button", { name: "Save quotation" }).click()
  await page.waitForURL(/\/quotations\/[0-9a-f-]{36}/)

  await open(page, "/dashboard/business-development")
  await drag("Waiting for yes", "Doing the work")
  await popup(page).getByRole("button", { name: "Yes, start the work order" }).click()
  await expect(popup(page)).toBeHidden()
  await drag("Doing the work", "To collect")
  await popup(page).getByRole("button", { name: "Create invoice" }).click()
  await expect(popup(page)).toBeHidden()
  await expect(column("To collect").getByRole("listitem").filter({ hasText: SECOND })).toContainText("8,000")
  await shot(page, "13-board")
})

test("one income list with every source, the goal on the same page", async ({ page }) => {
  await open(page, "/dashboard/income")
  const list = page.getByRole("list", { name: "Income list" })
  await expect(list.getByRole("listitem").filter({ hasText: CLIENT }).first()).toContainText("Business Development")
  await expect(page.getByRole("heading", { name: "Money received" })).toBeVisible()
  await expect(page.getByRole("heading", { name: "Money to collect" })).toBeVisible()
  await page.getByRole("button", { name: "Add income record" }).click()
  await popup(page).getByLabel("Total amount").fill("4321")
  await shot(page, "14-income-popup")
  await popup(page).getByRole("button", { name: "Add income", exact: true }).click()
  await expect(popup(page)).toBeHidden()
  await expect(list.getByRole("listitem").filter({ hasText: "4,321" })).toBeVisible()
  await page.getByRole("button", { name: "Add money" }).click()
  await popup(page).getByRole("button", { name: "Save payment" }).click()
  await expect(popup(page)).toBeHidden()
  await page.getByRole("button", { name: "Set goal" }).first().click()
  await popup(page).getByLabel("Goal amount").fill("100000")
  await popup(page).getByRole("button", { name: "Save goal" }).click()
  await expect(popup(page)).toBeHidden()
  await expect(page.getByRole("button", { name: "Edit goal" }).first()).toBeVisible()
  await page.getByRole("button", { name: "Edit goal" }).first().click()
  await expect(popup(page).getByLabel("Goal amount")).toHaveValue("100000")
  await page.keyboard.press("Escape")
  await expect(popup(page)).toBeHidden()
  await page.reload()
  await waitForHydration(page, "main button")
  await page.waitForTimeout(2500)
  await shot(page, "15-income")
  await page.screenshot({ path: `${process.env.BD_SHOTS ?? "test-results"}/15b-income-screen.png` })
  await page.getByRole("tab", { name: "Business Development" }).click()
  await expect(page).toHaveURL(/section=bd/)
  await expect(list.getByRole("listitem").filter({ hasText: "4,321" })).toHaveCount(0)
  await expect(list.getByRole("listitem").filter({ hasText: CLIENT }).first()).toBeVisible()
  await shot(page, "16-income-bd")
  await page.getByRole("tab", { name: "HR Services" }).click()
  await expect(page).toHaveURL(/section=hr/)
  await expect(page.getByText("No money here yet")).toBeVisible()
  await shot(page, "17-income-empty")
  await page.setViewportSize({ width: 390, height: 844 })
  await open(page, "/dashboard/income")
  await page.waitForTimeout(2500)
  await shot(page, "18-phone-income")
  expect(await fits(page), "income is wider than the phone").toBe(true)
})

test("every list looks the same and fits a phone", async ({ page }) => {
  for (const [i, path] of ["companies", "quotations", "work", "invoices", "payments"].entries()) {
    await open(page, `/dashboard/${path}`)
    await shot(page, `2${i}-${path}`)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  for (const path of ["business-development", "companies", "enquiries", "quotations", "work", "invoices", "payments", "income"]) {
    await open(page, `/dashboard/${path}`)
    await shot(page, `30-phone-${path}`)
    expect(await fits(page), `${path} is wider than the phone`).toBe(true)
  }
})
