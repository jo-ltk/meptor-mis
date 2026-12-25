import { expect, type Page } from "@playwright/test"
import { waitForHydration } from "./first-admin"

/** The Business Development popups, step by step, for every spec that needs a deal. */
export const popup = (page: Page) => page.getByRole("dialog")
export const idFromUrl = (page: Page) => new URL(page.url()).pathname.split("/").at(-1)!
/** The button of the "Next step" on a record page (the header may hold one with the same words). */
export const nextStep = (page: Page, label: string) => page.getByRole("main").getByRole("button", { name: new RegExp(`^${label}`) }).filter({ visible: true }).last()

const more = (page: Page) => popup(page).getByText("More details").click()
async function pick(page: Page, label: string, option: string | RegExp) {
  await popup(page).getByRole("combobox", { name: label }).click()
  await page.getByRole("option", { name: option }).filter({ visible: true }).first().click()
}

export async function openCompanyForm(page: Page) {
  await page.goto("/dashboard/companies?intent=company")
  await waitForHydration(page, '[role="dialog"] input[name="name"]')
}

export async function newCompany(page: Page, name: string, email?: string) {
  await openCompanyForm(page)
  await popup(page).getByLabel("Company name").fill(name)
  if (email) {
    await more(page)
    await popup(page).getByLabel("Email").fill(email)
  }
  await popup(page).getByRole("button", { name: "Save company" }).click()
  await page.waitForURL(/\/companies\/[0-9a-f-]{36}/)
  return idFromUrl(page)
}

/** On the page of a company. */
export async function newEnquiryHere(page: Page, need: string, assignee?: string) {
  await page.getByRole("button", { name: "New enquiry" }).first().click()
  await popup(page).getByLabel("What do they need?").fill(need)
  if (assignee) {
    await more(page)
    await pick(page, "Who will handle it?", assignee)
  }
  await popup(page).getByRole("button", { name: "Save enquiry" }).click()
  await page.waitForURL(/\/enquiries\/[0-9a-f-]{36}/)
  return idFromUrl(page)
}

/** On the page of an enquiry. */
export async function logCall(page: Page, outcome: string) {
  await page.getByRole("button", { name: /^Log call/ }).filter({ visible: true }).first().click()
  await popup(page).getByText(outcome, { exact: true }).click()
  await popup(page).getByRole("button", { name: "Save call" }).click()
  await expect(popup(page)).toBeHidden()
}

export async function makeQuotation(page: Page, items: { description: string; quantity?: string; price: string }[]) {
  await nextStep(page, "Make quotation").click()
  for (const [i, x] of items.entries()) {
    if (i) await popup(page).getByRole("button", { name: "+ Add item" }).click()
    await popup(page).getByLabel(`Item ${i + 1} description`).fill(x.description)
    if (x.quantity) await popup(page).getByLabel(`Item ${i + 1} quantity`).fill(x.quantity)
    await popup(page).getByLabel(`Item ${i + 1} unit price`).fill(x.price)
  }
}
export async function saveQuotation(page: Page) {
  await popup(page).getByRole("button", { name: "Save quotation" }).click()
  await page.waitForURL(/\/quotations\/[0-9a-f-]{36}/)
}

/** On the page of a draft quotation: sent, accepted, and the work started. */
export async function acceptAndStart(page: Page) {
  await nextStep(page, "Mark as sent").click()
  await page.getByRole("alertdialog").getByRole("button", { name: "Confirm", exact: true }).click()
  await nextStep(page, "Client said yes").click()
  await popup(page).getByRole("button", { name: "Yes, start the work order" }).click()
  await page.waitForURL(/\/work\/[0-9a-f-]{36}/)
  const id = idFromUrl(page)
  await nextStep(page, "Start work").click()
  await popup(page).getByRole("button", { name: "Start work" }).click()
  await expect(popup(page)).toBeHidden()
  return id
}
