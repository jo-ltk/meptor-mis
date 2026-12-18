import { PGlite } from "@electric-sql/pglite"
import { and, eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const { authState } = vi.hoisted(() => ({
  authState: { currentUser: { id: "edit-manager", name: "Manager", email: "edit-manager@example.com", role: "manager" } },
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
  invoiceDetail,
  invoiceDocument,
  recordPayment,
  reversePayment,
  updateInvoice,
  updateWorkStatus,
} from "@/lib/business-development/service"
import { PermissionError } from "@/lib/session"
import { ensureTestUserWithOrg } from "./helpers/tenant-fixture"

const users = [
  { id: "edit-manager", name: "Manager", email: "edit-manager@example.com", role: "manager" },
  { id: "edit-admin", name: "Admin", email: "edit-admin@example.com", role: "admin" },
  { id: "edit-employee", name: "Employee", email: "edit-employee@example.com", role: "employee" },
  { id: "edit-viewer", name: "Viewer", email: "edit-viewer@example.com", role: "viewer" },
] as const
const actAs = (u: (typeof users)[number]) => {
  authState.currentUser = { ...u }
}

let client: PGlite
let db: Db
let seq = 0

/** Real records through the service: company → enquiry → quotation (₹1,00,000) → accepted work order in progress. */
async function work(agreed = "100000") {
  actAs(users[0])
  const n = ++seq
  const { company } = await createCompany({ name: `Invoice Edit Co ${n}` })
  const enquiry = await createEnquiry({
    companyId: company.id,
    enquiryDate: "2026-11-01",
    description: "Edit test",
    assigneeId: "edit-employee",
  })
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
const edit = (invoiceId: string, over: Partial<{ invoiceNumber: string; invoiceDate: string; dueDate: string; amount: string }> = {}) =>
  updateInvoice({ invoiceId, invoiceNumber: "X", invoiceDate: "2026-11-20", dueDate: "", amount: "1000", ...over })

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  for (const u of users) await ensureTestUserWithOrg(db, u)
})
afterAll(async () => client?.close())

describe("BD money: correcting an unpaid invoice", () => {
  it("corrects number, dates and amount, records an audit entry, and the balance/PDF follow", async () => {
    const order = await work()
    const invoice = await createInvoice({ workOrderId: order.id, invoiceNumber: "MEP/EDIT/1", invoiceDate: "2026-11-20", amount: "40000" })
    const result = await edit(invoice.id, {
      invoiceNumber: "MEP/EDIT/1A",
      invoiceDate: "2026-11-21",
      dueDate: "2026-12-06",
      amount: "45,000.50",
    })
    expect(result.changed).toBe(true)
    expect(result.invoice).toMatchObject({
      invoiceNumber: "MEP/EDIT/1A",
      invoiceDate: "2026-11-21",
      dueDate: "2026-12-06",
      amountMinor: 4_500_050,
      companyId: invoice.companyId,
      workOrderId: order.id,
      currency: "INR",
    })
    const detail = (await invoiceDetail(invoice.id))!
    expect([detail.allocatedMinor, detail.outstandingMinor]).toEqual([0, 4_500_050])
    expect((await invoiceDocument(invoice.id))!.totalMinor).toBe(4_500_050)
    const [log] = await db
      .select()
      .from(s.auditLogs)
      .where(and(eq(s.auditLogs.action, "bd.invoice.update"), eq(s.auditLogs.entityId, invoice.id)))
    expect(log.userId).toBe("edit-manager")
    expect(log.details).toMatchObject({
      changes: { amountMinor: { from: 4_000_000, to: 4_500_050 }, invoiceNumber: { from: "MEP/EDIT/1", to: "MEP/EDIT/1A" } },
    })
  })

  it("reports no change when nothing differs (no audit entry)", async () => {
    const order = await work()
    const invoice = await createInvoice({ workOrderId: order.id, invoiceNumber: "MEP/EDIT/2", invoiceDate: "2026-11-20", amount: "1000" })
    expect((await edit(invoice.id, { invoiceNumber: "MEP/EDIT/2" })).changed).toBe(false)
    expect(
      await db
        .select()
        .from(s.auditLogs)
        .where(and(eq(s.auditLogs.action, "bd.invoice.update"), eq(s.auditLogs.entityId, invoice.id))),
    ).toHaveLength(0)
  })

  it("keeps the work-order cap: all invoices together cannot exceed the agreed amount", async () => {
    const order = await work("100000")
    const a = await createInvoice({ workOrderId: order.id, invoiceNumber: "MEP/EDIT/3A", invoiceDate: "2026-11-20", amount: "60000" })
    await createInvoice({ workOrderId: order.id, invoiceNumber: "MEP/EDIT/3B", invoiceDate: "2026-11-20", amount: "30000" })
    await expect(edit(a.id, { invoiceNumber: "MEP/EDIT/3A", amount: "70000.01" })).rejects.toThrow(/cannot exceed the work order amount/)
    expect((await edit(a.id, { invoiceNumber: "MEP/EDIT/3A", amount: "70000" })).invoice.amountMinor).toBe(7_000_000)
  })

  it("rejects bad input: due before invoice date, zero/over-precise amounts, duplicate numbers", async () => {
    const order = await work()
    const a = await createInvoice({ workOrderId: order.id, invoiceNumber: "MEP/EDIT/4A", invoiceDate: "2026-11-20", amount: "1000" })
    await createInvoice({ workOrderId: order.id, invoiceNumber: "MEP/EDIT/4B", invoiceDate: "2026-11-20", amount: "1000" })
    await expect(edit(a.id, { invoiceNumber: "MEP/EDIT/4A", invoiceDate: "2026-11-20", dueDate: "2026-11-19" })).rejects.toThrow(/due date/)
    for (const amount of ["0", "1.234", "-5"]) await expect(edit(a.id, { invoiceNumber: "MEP/EDIT/4A", amount })).rejects.toThrow()
    await expect(edit(a.id, { invoiceNumber: "MEP/EDIT/4B" })).rejects.toThrow()
    expect((await invoiceDetail(a.id))!.invoice.invoiceNumber).toBe("MEP/EDIT/4A")
  })

  it("is final once a payment is allocated — even after that payment is reversed", async () => {
    const order = await work()
    const invoice = await createInvoice({ workOrderId: order.id, invoiceNumber: "MEP/EDIT/5", invoiceDate: "2026-11-20", amount: "1000" })
    const payment = await recordPayment({
      companyId: order.companyId,
      paymentDate: "2026-11-21",
      amount: "500",
      currency: "INR",
      reference: "EDIT-PAY-5",
      idempotencyKey: "edit-pay-5",
      allocations: [{ invoiceId: invoice.id, amount: "500" }],
    })
    await expect(edit(invoice.id, { invoiceNumber: "MEP/EDIT/5", amount: "900" })).rejects.toThrow(/payments allocated/)
    await reversePayment(payment.id, "Bounced")
    await expect(edit(invoice.id, { invoiceNumber: "MEP/EDIT/5", amount: "900" })).rejects.toThrow(/payments allocated/)
    expect((await invoiceDetail(invoice.id))!.invoice.amountMinor).toBe(100_000)
  })

  it("only finance roles (Admin, MIS Manager) may correct invoices", async () => {
    const order = await work()
    const invoice = await createInvoice({ workOrderId: order.id, invoiceNumber: "MEP/EDIT/6", invoiceDate: "2026-11-20", amount: "1000" })
    for (const u of [users[2], users[3]]) {
      actAs(u)
      await expect(edit(invoice.id, { invoiceNumber: "MEP/EDIT/6", amount: "2000" })).rejects.toBeInstanceOf(PermissionError)
    }
    actAs(users[1])
    expect((await edit(invoice.id, { invoiceNumber: "MEP/EDIT/6", amount: "2000" })).invoice.amountMinor).toBe(200_000)
  })
})
