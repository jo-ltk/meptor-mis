/**
 * Business Development date inputs: an impossible calendar date ("2026-02-31") must be refused with a friendly
 * message, never reach Postgres (whose raw "date/time field value out of range" error must not leak to the form).
 */
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const { authState } = vi.hoisted(() => ({
  authState: { currentUser: { id: "dt-manager", name: "Manager", email: "dt-manager@example.com", role: "manager" } },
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
  recordPayment,
  updateWorkStatus,
} from "@/lib/business-development/service"
import { ensureTestUserWithOrg } from "./helpers/tenant-fixture"

let client: PGlite
let db: Db
let seq = 0

async function work() {
  const n = ++seq
  const { company } = await createCompany({ name: `Date Co ${n}` })
  const enquiry = await createEnquiry({ companyId: company.id, enquiryDate: "2026-11-01", description: "Date test" })
  const quote = await createQuotation({
    enquiryId: enquiry.id,
    quoteDate: "2026-11-02",
    currency: "INR",
    items: [{ description: "Fee", quantity: "1", unitPrice: "100000" }],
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
  await ensureTestUserWithOrg(db, authState.currentUser)
})
afterAll(async () => client?.close())

const DB_LEAK = /date\/time|invalid input syntax|violates|out of range|relation "|syntax error|Failed query/i
async function messageOf(p: Promise<unknown>) {
  try {
    await p
  } catch (e) {
    return e instanceof Error ? e.message : String(e)
  }
  return null
}

describe("BD dates: impossible calendar dates are refused with a friendly message", () => {
  it.each(["2026-02-31", "2026-13-01", "2026-00-10", "2026-04-31"])("%s", async (bad) => {
    const order = await work()
    const checks: Record<string, () => Promise<unknown>> = {
      invoiceDate: () => createInvoice({ workOrderId: order.id, invoiceNumber: `DT/${bad}`, invoiceDate: bad, amount: "1000" }),
      dueDate: () => createInvoice({ workOrderId: order.id, invoiceNumber: `DT2/${bad}`, invoiceDate: "2026-11-20", dueDate: bad, amount: "1000" }),
      enquiryDate: () => createCompany({ name: `Date Enq Co ${bad}` }).then(({ company }) =>
        createEnquiry({ companyId: company.id, enquiryDate: bad, description: "x" }),
      ),
      quoteDate: async () => createQuotation({
        enquiryId: (await createEnquiry({ companyId: order.companyId, enquiryDate: "2026-11-03", description: "q" })).id,
        quoteDate: bad,
        currency: "INR",
        items: [{ description: "Fee", quantity: "1", unitPrice: "10" }],
      }),
      paymentDate: () => recordPayment({
        companyId: order.companyId,
        paymentDate: bad,
        amount: "10",
        currency: "INR",
        idempotencyKey: `dt-pay-${bad}`,
        allocations: [],
      }),
    }
    for (const [field, p] of Object.entries(checks)) {
      const message = await messageOf(p())
      expect(message, `${field} must be rejected`).not.toBeNull()
      expect(message, `${field} must not leak a database error`).not.toMatch(DB_LEAK)
    }
  })
})
