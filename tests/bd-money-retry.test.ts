import { PGlite } from "@electric-sql/pglite"
import { and, eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const { authState } = vi.hoisted(() => ({
  authState: { currentUser: { id: "retry-manager", name: "Manager", email: "retry-manager@example.com", role: "manager" } },
}))

vi.mock("@/lib/session", async () => {
  const { can } = await import("@/lib/permissions")
  class PermissionError extends Error {}
  class SessionEndedError extends PermissionError {}
  return {
    PermissionError,
    SessionEndedError,
    getCurrentUser: async () => authState.currentUser,
    getRequestUser: () => undefined,
    withRequestUser: async (_user: unknown, fn: () => Promise<unknown>) => fn(),
    requirePermission: async (permission: Parameters<typeof can>[1]) => {
      if (!can(authState.currentUser.role, permission)) throw new PermissionError("Forbidden")
      return authState.currentUser
    },
  }
})
vi.mock("server-only", () => ({}))

import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import {
  createCompany,
  createEnquiry,
  createInvoice,
  createQuotation,
  decideQuotation,
  updateWorkStatus,
} from "@/lib/business-development/service"
import { ensureTestUserWithOrg } from "./helpers/tenant-fixture"

const users = [
  { id: "retry-manager", name: "Manager", email: "retry-manager@example.com", role: "manager" },
  { id: "retry-employee", name: "Employee", email: "retry-employee@example.com", role: "employee" },
] as const

let client: PGlite
let db: Db
let seq = 0

const countWhere = async (table: typeof s.bdEnquiries | typeof s.bdQuotations | typeof s.bdInvoices, column: unknown, id: string) =>
  (await db.select().from(table as typeof s.bdEnquiries).where(eq(column as typeof s.bdEnquiries.id, id))).length

async function company() {
  const { company } = await createCompany({ name: `Retry Co ${++seq}` })
  return company
}
const enquiryInput = (companyId: string) => ({
  companyId,
  enquiryDate: "2026-11-01",
  contact: "Asha",
  phone: "9876543210",
  description: "Retry test",
  assigneeId: "retry-employee",
})
async function workOrder(agreed = "100000") {
  const c = await company()
  const enquiry = await createEnquiry(enquiryInput(c.id))
  const quote = await createQuotation({
    enquiryId: enquiry.id,
    quoteDate: "2026-11-02",
    currency: "INR",
    items: [{ description: "Placement fee", quantity: "1", unitPrice: agreed }],
  })
  await decideQuotation({ quotationId: quote.id, status: "Sent" })
  const { order } = await decideQuotation({ quotationId: quote.id, status: "Accepted" })
  await updateWorkStatus({ workOrderId: order!.id, status: "In Progress" })
  return order!
}

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  for (const u of users) await ensureTestUserWithOrg(db, u)
})
afterAll(async () => client?.close())

describe("BD create forms: Save pressed again after a slow first save", () => {
  it("an enquiry retried from the same form (same key, attempt 2) returns the first record instead of a duplicate", async () => {
    const c = await company()
    const first = await createEnquiry({ ...enquiryInput(c.id), submissionKey: "enq-key-1", submissionAttempt: "1" })
    const retry = await createEnquiry({ ...enquiryInput(c.id), submissionKey: "enq-key-1", submissionAttempt: "2" })
    expect(retry.id).toBe(first.id)
    expect(await countWhere(s.bdEnquiries, s.bdEnquiries.companyId, c.id)).toBe(1)
    const [log] = await db
      .select()
      .from(s.auditLogs)
      .where(and(eq(s.auditLogs.action, "bd.enquiry.create"), eq(s.auditLogs.entityId, first.id)))
    expect(log.details).toMatchObject({ submissionKey: "enq-key-1" })
  })

  it("overlapping submits from one form (first still running when the retry arrives) create one enquiry", async () => {
    const c = await company()
    const [a, b] = await Promise.all([
      createEnquiry({ ...enquiryInput(c.id), submissionKey: "enq-key-2", submissionAttempt: "1" }),
      createEnquiry({ ...enquiryInput(c.id), submissionKey: "enq-key-2", submissionAttempt: "2" }),
    ])
    expect(b.id).toBe(a.id)
    expect(await countWhere(s.bdEnquiries, s.bdEnquiries.companyId, c.id)).toBe(1)
  })

  it("a fresh form (attempt 1) still creates a deliberate second identical enquiry; a retry with changed details is new", async () => {
    const c = await company()
    const first = await createEnquiry({ ...enquiryInput(c.id), submissionKey: "enq-key-3", submissionAttempt: "1" })
    const second = await createEnquiry({ ...enquiryInput(c.id), submissionKey: "enq-key-4", submissionAttempt: "1" })
    const edited = await createEnquiry({ ...enquiryInput(c.id), description: "Changed", submissionKey: "enq-key-4", submissionAttempt: "2" })
    expect(new Set([first.id, second.id, edited.id]).size).toBe(3)
    expect(await countWhere(s.bdEnquiries, s.bdEnquiries.companyId, c.id)).toBe(3)
  })

  it("a retried quotation is saved once, with one set of items and one number", async () => {
    const c = await company()
    const enquiry = await createEnquiry(enquiryInput(c.id))
    const input = {
      enquiryId: enquiry.id,
      quoteDate: "2026-11-02",
      currency: "INR",
      items: [{ description: "Placement fee", quantity: "2", unitPrice: "25000", taxRate: "18" }],
      submissionKey: "quote-key-1",
    }
    const first = await createQuotation({ ...input, submissionAttempt: "1" })
    const retry = await createQuotation({ ...input, submissionAttempt: "2" })
    expect(retry).toMatchObject({ id: first.id, quoteNumber: first.quoteNumber, amountMinor: first.amountMinor })
    expect(await countWhere(s.bdQuotations, s.bdQuotations.enquiryId, enquiry.id)).toBe(1)
    const items = await db.select().from(s.bdQuotationItems).where(eq(s.bdQuotationItems.quotationId, first.id))
    expect(items).toHaveLength(1)
  })

  it("a retried invoice (blank amount = remaining) returns the first invoice instead of refusing or invoicing twice", async () => {
    const order = await workOrder("100000")
    const input = { workOrderId: order.id, invoiceNumber: "MEP/RETRY/1", invoiceDate: "2026-11-20", amount: "", submissionKey: "inv-key-1" }
    const first = await createInvoice({ ...input, submissionAttempt: "1" })
    expect(first.amountMinor).toBe(10_000_000)
    const retry = await createInvoice({ ...input, submissionAttempt: "2" })
    expect(retry.id).toBe(first.id)
    const invoices = await db.select().from(s.bdInvoices).where(eq(s.bdInvoices.workOrderId, order.id))
    expect(invoices.map((i) => i.amountMinor)).toEqual([10_000_000])
  })

  it("a retried invoice with an amount still respects the agreed total for a genuinely different invoice", async () => {
    const order = await workOrder("100000")
    const base = { workOrderId: order.id, invoiceDate: "2026-11-20", submissionKey: "inv-key-2" }
    const first = await createInvoice({ ...base, invoiceNumber: "MEP/RETRY/2", amount: "60000", submissionAttempt: "1" })
    expect((await createInvoice({ ...base, invoiceNumber: "MEP/RETRY/2", amount: "60000", submissionAttempt: "2" })).id).toBe(first.id)
    // Different number on the retry = a different invoice: the normal over-invoicing rule applies.
    await expect(
      createInvoice({ ...base, invoiceNumber: "MEP/RETRY/3", amount: "60000", submissionAttempt: "3" }),
    ).rejects.toThrow()
    expect(await countWhere(s.bdInvoices, s.bdInvoices.workOrderId, order.id)).toBe(1)
  })
})
