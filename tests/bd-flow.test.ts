import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const { auth } = vi.hoisted(() => ({ auth: { user: { id: "flow-admin", name: "Admin", email: "flow-admin@example.com", role: "admin" } } }))
vi.mock("@/lib/session", async () => {
  const { can } = await import("@/lib/permissions")
  class PermissionError extends Error {}
  class SessionEndedError extends PermissionError {}
  return {
    PermissionError,
    SessionEndedError,
    getCurrentUser: async () => auth.user,
    getRequestUser: () => undefined,
    withRequestUser: async (_user: unknown, fn: () => Promise<unknown>) => fn(),
    requirePermission: async (permission: Parameters<typeof can>[1]) => {
      if (!can(auth.user.role, permission)) throw new PermissionError("Forbidden")
      return auth.user
    },
  }
})

import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import {
  bdOpenWork,
  bdWaiting,
  createCompany,
  createEnquiry,
  createEnquiryForCompany,
  createInvoice,
  createQuotation,
  dashboardData,
  dealTrack,
  decideQuotation,
  enquiryDefaults,
  hasUnpaidInvoice,
  invoiceDefaults,
  paymentDefaults,
  quotationDefaults,
  recordPayment,
  updateWorkStatus,
} from "@/lib/business-development/service"
import { DuplicateCompanyError } from "@/lib/business-development/rules"
import { addDays, today } from "@/lib/dates"
import { ensureTestUserWithOrg } from "./helpers/tenant-fixture"

let client: PGlite
const TODAY = today("Asia/Kolkata")
const actAs = (role: "admin" | "employee" | "viewer") => {
  auth.user = { id: `flow-${role}`, name: role, email: `flow-${role}@example.com`, role }
}
const base = { enquiryDate: TODAY, contact: "", phone: "", email: "", leadSourceId: "", serviceTypeId: "", assigneeId: "", priority: "normal", notes: "" }
const enquiryFor = (companyId: string, over: Partial<typeof base> = {}) => createEnquiry({ ...base, ...over, companyId, description: "Payroll for 40 staff" })
const newCompany = async (name: string) => (await createCompany({ name })).company
const quote = (enquiryId: string, unitPrice = "1000") =>
  createQuotation({ enquiryId, quoteDate: TODAY, currency: "INR", items: [{ description: "Payroll", quantity: "1", unitPrice }] })
async function acceptedWork(name: string, over: Partial<typeof base> = {}) {
  const company = await newCompany(name)
  const enquiry = await enquiryFor(company.id, over)
  const q = await quote(enquiry.id)
  await decideQuotation({ quotationId: q.id, status: "Sent" })
  const { order } = await decideQuotation({ quotationId: q.id, status: "Accepted" })
  return { company, enquiry, quote: q, work: order! }
}

beforeAll(async () => {
  client = new PGlite()
  const db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  for (const role of ["admin", "employee", "viewer"]) await ensureTestUserWithOrg(db, { id: `flow-${role}`, name: role, email: `flow-${role}@example.com`, role })
})
afterAll(async () => {
  await client.close()
})
beforeEach(() => actAs("admin"))

describe("the deal flow", () => {
  it("moves a deal through the four columns of the board and off it when it is paid", async () => {
    const at = async (name: string) => {
      const { board } = await dashboardData()
      return (["quote", "decide", "work", "collect"] as const).filter((k) => board[k].cards.some((c) => c.company === name))
    }
    const company = await newCompany("Board Traders")
    const enquiry = await enquiryFor(company.id)
    expect(await at("Board Traders")).toEqual(["quote"])
    const q = await quote(enquiry.id)
    expect(await at("Board Traders")).toEqual(["decide"])
    await decideQuotation({ quotationId: q.id, status: "Sent" })
    const { order } = await decideQuotation({ quotationId: q.id, status: "Accepted" })
    expect(await at("Board Traders")).toEqual(["work"])
    await updateWorkStatus({ workOrderId: order!.id, status: "In Progress" })
    const invoice = await createInvoice({ workOrderId: order!.id, invoiceNumber: "BT-1", invoiceDate: TODAY, dueDate: addDays(TODAY, 15) })
    await updateWorkStatus({ workOrderId: order!.id, status: "Completed" })
    expect(await at("Board Traders")).toEqual(["collect"])
    const { board } = await dashboardData()
    expect(board.collect.money.find((m) => m.currency === "INR")?.amountMinor).toBeGreaterThanOrEqual(100_000)
    await recordPayment({
      companyId: company.id,
      paymentDate: TODAY,
      amount: "1000",
      currency: "INR",
      method: "UPI",
      idempotencyKey: crypto.randomUUID(),
      allocations: [{ invoiceId: invoice.id, amount: "1000" }],
    })
    expect(await at("Board Traders")).toEqual([])
  })

  it("keeps finished work on the board until all of it is invoiced", async () => {
    const { work } = await acceptedWork("Half Invoiced")
    await updateWorkStatus({ workOrderId: work.id, status: "In Progress" })
    await createInvoice({ workOrderId: work.id, invoiceNumber: "HI-1", invoiceDate: TODAY, amount: "400" })
    await updateWorkStatus({ workOrderId: work.id, status: "Completed" })
    const card = (await dashboardData()).board.work.cards.find((c) => c.id === work.id)
    expect(card).toMatchObject({ status: "Completed", amountMinor: 60_000 })
    expect(await invoiceDefaults(work.id)).toMatchObject({ remainingMinor: 60_000, currency: "INR" })
  })

  it("shows an employee only their own cards and links", async () => {
    const mine = await acceptedWork("Assigned Co", { assigneeId: "flow-employee" })
    const other = await acceptedWork("Somebody Else Co")
    actAs("employee")
    const names = (await dashboardData()).board.work.cards.map((c) => c.company)
    expect(names).toContain("Assigned Co")
    expect(names).not.toContain("Somebody Else Co")
    expect((await dealTrack(mine.enquiry.id))?.quotes).toHaveLength(1)
    expect(await dealTrack(other.enquiry.id)).toMatchObject({ enquiryId: null, quotes: [], work: [], invoices: [] })
  })

  it("follows one deal from enquiry to payment", async () => {
    const { company, enquiry, quote: q, work } = await acceptedWork("Track Co")
    await updateWorkStatus({ workOrderId: work.id, status: "In Progress" })
    await createInvoice({ workOrderId: work.id, invoiceNumber: "TC-1", invoiceDate: TODAY })
    expect(await dealTrack(enquiry.id)).toEqual({
      enquiryId: enquiry.id,
      enquiryStatus: "Work Confirmed",
      companyId: company.id,
      company: "Track Co",
      quotes: [{ id: q.id, number: q.quoteNumber, status: "Accepted" }],
      work: [{ id: work.id, number: work.orderNumber, status: "In Progress", remainingMinor: 0 }],
      invoices: [{ id: expect.any(String), workId: work.id, number: "TC-1", outstandingMinor: 100_000 }],
    })
    expect(await dealTrack("not-an-id")).toBeNull()
  })
})

describe("what the popups open with", () => {
  it("offers the number after the last invoice, skipping used ones, and the client's usual term", async () => {
    const { work } = await acceptedWork("Term Co")
    await updateWorkStatus({ workOrderId: work.id, status: "In Progress" })
    await createInvoice({ workOrderId: work.id, invoiceNumber: "INV-2026-042", invoiceDate: "2026-12-10", amount: "100" })
    await createInvoice({ workOrderId: work.id, invoiceNumber: "INV-2026-041", invoiceDate: "2026-12-01", dueDate: "2026-12-31", amount: "100" })
    expect(await invoiceDefaults(work.id)).toMatchObject({ number: "INV-2026-043", today: TODAY, dueDate: addDays(TODAY, 30), remainingMinor: 80_000 })
  })

  it("lists every unpaid invoice of the company, oldest first, and how it paid last time", async () => {
    const { company, work } = await acceptedWork("Payer Co")
    await updateWorkStatus({ workOrderId: work.id, status: "In Progress" })
    const late = await createInvoice({ workOrderId: work.id, invoiceNumber: "P-2", invoiceDate: "2026-12-02", dueDate: "2026-12-20", amount: "300" })
    const early = await createInvoice({ workOrderId: work.id, invoiceNumber: "P-1", invoiceDate: "2026-12-01", dueDate: "2026-12-05", amount: "200" })
    await recordPayment({
      companyId: company.id,
      paymentDate: TODAY,
      amount: "50",
      currency: "INR",
      method: "Cheque",
      idempotencyKey: crypto.randomUUID(),
      allocations: [{ invoiceId: early.id, amount: "50" }],
    })
    const d = await paymentDefaults(company.id)
    expect(d.invoices.map((i) => [i.id, i.outstandingMinor])).toEqual([
      [early.id, 15_000],
      [late.id, 30_000],
    ])
    expect(d.method).toBe("Cheque")
    expect((await paymentDefaults()).companies.map((c) => c.name)).toContain("Payer Co")
  })

  it("offers Record payment only while an invoice is unpaid", async () => {
    const { company, work } = await acceptedWork("Owes Nothing Yet")
    expect(await hasUnpaidInvoice(company.id)).toBe(false)
    await updateWorkStatus({ workOrderId: work.id, status: "In Progress" })
    const before = await bdOpenWork()
    const invoice = await createInvoice({ workOrderId: work.id, invoiceNumber: "OWE-1", invoiceDate: TODAY, dueDate: addDays(TODAY, 5), amount: "100" })
    expect(await hasUnpaidInvoice(company.id)).toBe(true)
    expect(await hasUnpaidInvoice()).toBe(true)
    expect((await bdOpenWork()).invoices).toBe(before.invoices + 1)
    await recordPayment({
      companyId: company.id,
      paymentDate: TODAY,
      amount: "100",
      currency: "INR",
      method: "UPI",
      idempotencyKey: crypto.randomUUID(),
      allocations: [{ invoiceId: invoice.id, amount: "100" }],
    })
    expect(await hasUnpaidInvoice(company.id)).toBe(false)
    expect((await bdOpenWork()).invoices).toBe(before.invoices)
  })

  it("the menu counts an invoice to collect once it is past due, until it is paid in full", async () => {
    const { company, work } = await acceptedWork("Badge Co")
    await updateWorkStatus({ workOrderId: work.id, status: "In Progress" })
    const toCollect = async () => (await bdWaiting()).invoicesOverdue
    const before = await toCollect()
    const invoice = { workOrderId: work.id, invoiceDate: addDays(TODAY, -20), amount: "100" }
    const late = await createInvoice({ ...invoice, invoiceNumber: "B-1", dueDate: addDays(TODAY, -1) })
    await createInvoice({ ...invoice, invoiceNumber: "B-2", dueDate: TODAY })
    expect(await toCollect()).toBe(before + 1)
    const pay = (amount: string) =>
      recordPayment({
        companyId: company.id,
        paymentDate: TODAY,
        amount,
        currency: "INR",
        method: "Cheque",
        idempotencyKey: crypto.randomUUID(),
        allocations: [{ invoiceId: late.id, amount }],
      })
    await pay("40")
    expect(await toCollect()).toBe(before + 1)
    await pay("60")
    expect(await toCollect()).toBe(before)
    actAs("employee")
    expect(await toCollect()).toBe(0)
  })

  it("starts a quotation from what the enquiry asks for", async () => {
    const enquiry = await enquiryFor((await newCompany("Quote Start")).id)
    expect(await quotationDefaults(enquiry.id)).toMatchObject({ description: "Payroll for 40 staff", currency: "INR" })
    expect((await enquiryDefaults()).companies.map((c) => c.name)).toContain("Quote Start")
  })

  it("is refused to people who may not save it", async () => {
    const { work } = await acceptedWork("Refused Co")
    actAs("employee")
    await expect(invoiceDefaults(work.id)).rejects.toThrow()
    await expect(paymentDefaults()).rejects.toThrow()
    actAs("viewer")
    await expect(enquiryDefaults()).rejects.toThrow()
  })
})

describe("an enquiry with its company in one step", () => {
  const ask = (company: string, over: Record<string, unknown> = {}) => createEnquiryForCompany({ ...base, description: "Needs a cook", company, ...over })

  it("adds a new company, and uses the same one however its name is typed", async () => {
    const first = await ask("Fresh Foods Pvt Ltd", { phone: "9847012345" })
    const second = await ask("  fresh  FOODS pvt ltd ")
    expect(second.companyId).toBe(first.companyId)
    expect(second.id).not.toBe(first.id)
  })

  it("asks before adding a company whose phone belongs to another, and adds nothing until then", async () => {
    await ask("Phone Owner", { phone: "9847099999" })
    await expect(ask("Phone Borrower", { phone: "9847099999" })).rejects.toBeInstanceOf(DuplicateCompanyError)
    expect((await enquiryDefaults()).companies.map((c) => c.name)).not.toContain("Phone Borrower")
    const saved = await ask("Phone Borrower", { phone: "9847099999", confirmDuplicate: true })
    expect(saved.companyId).toBeTruthy()
  })

  it("is refused to an employee", async () => {
    actAs("employee")
    await expect(ask("Nope Ltd")).rejects.toThrow()
  })
})
