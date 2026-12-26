/** The same Business Development save sent twice (its answer was lost): stored once, and no false error. */
import { PGlite } from "@electric-sql/pglite"
import { eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const { authState } = vi.hoisted(() => ({
  authState: { currentUser: { id: "twice-manager", name: "Manager", email: "twice-manager@example.com", role: "manager" } },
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
  allocatePayment,
  createCompany,
  createEnquiry,
  createInvoice,
  createQuotation,
  decideQuotation,
  recordPayment,
  updateWorkStatus,
} from "@/lib/business-development/service"
import { ensureTestUserWithOrg } from "./helpers/tenant-fixture"

const users = [
  { id: "twice-manager", name: "Manager", email: "twice-manager@example.com", role: "manager" },
  { id: "twice-admin", name: "Admin", email: "twice-admin@example.com", role: "admin" },
  { id: "twice-employee", name: "Employee", email: "twice-employee@example.com", role: "employee" },
  { id: "twice-viewer", name: "Viewer", email: "twice-viewer@example.com", role: "viewer" },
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
  const { company } = await createCompany({ name: `Save Twice Co ${n}` })
  const enquiry = await createEnquiry({
    companyId: company.id,
    enquiryDate: "2026-11-01",
    description: "Edit test",
    assigneeId: "twice-employee",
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

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  for (const u of users) await ensureTestUserWithOrg(db, u)
})
afterAll(async () => client?.close())

describe("BD saves sent twice", () => {
  it("putting a payment on an invoice again with the same form stores it once", async () => {
    const order = await work("1000")
    const invoice = await createInvoice({ workOrderId: order.id, invoiceNumber: "TWICE/1", invoiceDate: "2026-11-20", amount: "1000" })
    const payment = await recordPayment({
      companyId: order.companyId,
      paymentDate: "2026-11-21",
      amount: "1000",
      currency: "INR",
      idempotencyKey: "twice-pay-1",
      allocations: [],
    })
    const rows = () => db.select().from(s.bdPaymentAllocations).where(eq(s.bdPaymentAllocations.paymentId, payment.id))
    const put = (amount: string, submissionKey?: string) =>
      allocatePayment({ paymentId: payment.id, submissionKey, allocations: [{ invoiceId: invoice.id, amount }] })
    await put("300", "form-1")
    await put("300", "form-1")
    expect(await rows()).toHaveLength(1)
    // Another amount is not the same save: it is not silently taken for one.
    await expect(put("400", "form-1")).rejects.toThrow(/already put this payment/)
    // A new form, or a call without a key, is a new entry.
    await put("300", "form-2")
    await put("100")
    expect((await rows()).map((r) => r.amountMinor).sort((a, b) => a - b)).toEqual([10_000, 30_000, 30_000])
  })

  it("saving the same final work status again is not an error, a real change still is", async () => {
    const order = await work()
    const save = (status: "Completed" | "Cancelled" | "In Progress", actualEndDate?: string) =>
      updateWorkStatus({ workOrderId: order.id, status, actualEndDate })
    await save("Completed", "2026-11-25")
    await expect(save("Completed", "2026-11-25")).resolves.toBe(true)
    await expect(save("Completed", "2026-11-26")).rejects.toThrow(/cannot be changed/)
    await expect(save("In Progress")).rejects.toThrow(/cannot be changed/)
    const history = await db.select().from(s.bdWorkHistory).where(eq(s.bdWorkHistory.workOrderId, order.id))
    expect(history.filter((h) => h.toStatus === "Completed")).toHaveLength(1)
  })
})
