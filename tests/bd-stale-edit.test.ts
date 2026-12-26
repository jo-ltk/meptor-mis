/** An edit form opened before somebody else saved the same record: refused with a clear message, nothing overwritten. */
import { PGlite } from "@electric-sql/pglite"
import { eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const { authState } = vi.hoisted(() => ({
  authState: { currentUser: { id: "stale-manager", name: "Manager", email: "stale-manager@example.com", role: "manager" } },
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
  updateCompany,
  updateEnquiry,
  updateInvoice,
  updateWorkOrder,
  updateWorkStatus,
} from "@/lib/business-development/service"
import { CHANGED_SINCE_OPENED, invoiceVersion } from "@/lib/business-development/rules"
import { ensureTestUserWithOrg } from "./helpers/tenant-fixture"

const users = [
  { id: "stale-manager", name: "Manager", email: "stale-manager@example.com", role: "manager" },
  { id: "stale-admin", name: "Admin", email: "stale-admin@example.com", role: "admin" },
  { id: "stale-employee", name: "Employee", email: "stale-employee@example.com", role: "employee" },
  { id: "stale-viewer", name: "Viewer", email: "stale-viewer@example.com", role: "viewer" },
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
  const { company } = await createCompany({ name: `Stale Edit Co ${n}` })
  const enquiry = await createEnquiry({
    companyId: company.id,
    enquiryDate: "2026-11-01",
    description: "Edit test",
    assigneeId: "stale-employee",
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

/** Later than the form's version, however fast the test runs. */
const later = () => new Promise((r) => setTimeout(r, 5))

describe("BD edits from an old form", () => {
  it("company, enquiry and work order: the old form is refused, the same save again and a call without a version are not", async () => {
    const order = await work()
    const row = async (table: typeof s.bdCompanies | typeof s.bdEnquiries | typeof s.bdWorkOrders, id: string) =>
      (await db.select({ updatedAt: table.updatedAt, notes: table === s.bdWorkOrders ? s.bdWorkOrders.description : (table as typeof s.bdCompanies).notes }).from(table as typeof s.bdCompanies).where(eq(table.id, id)))[0]
    const [company] = await db.select().from(s.bdCompanies).where(eq(s.bdCompanies.id, order.companyId))
    const cases = [
      { table: s.bdCompanies, id: company.id, save: (notes: string, version?: string) => updateCompany({ companyId: company.id, name: company.name, notes, version }) },
      { table: s.bdEnquiries, id: order.enquiryId, save: (notes: string, version?: string) => updateEnquiry({ enquiryId: order.enquiryId, notes, version }) },
      { table: s.bdWorkOrders, id: order.id, save: (description: string, version?: string) => updateWorkOrder({ workOrderId: order.id, description, version }) },
    ]
    for (const { table, id, save } of cases) {
      const opened = (await row(table, id)).updatedAt.toISOString()
      await later()
      expect((await save("First", opened)).changed).toBe(true)
      expect((await save("First", opened)).changed).toBe(false)
      await expect(save("Second", opened)).rejects.toThrow(CHANGED_SINCE_OPENED)
      expect((await row(table, id)).notes).toBe("First")
      expect((await save("Second", (await row(table, id)).updatedAt.toISOString())).changed).toBe(true)
      expect((await save("Third")).changed).toBe(true)
    }
  })

  it("enquiry: a status changed by somebody else is a conflict, not a missing reason", async () => {
    const order = await work()
    const enquiry = await createEnquiry({ companyId: order.companyId, enquiryDate: "2026-11-01", description: "More" })
    await later()
    await updateEnquiry({ enquiryId: enquiry.id, status: "Interested", reason: "They called" })
    await expect(updateEnquiry({ enquiryId: enquiry.id, status: "New", version: enquiry.updatedAt.toISOString() })).rejects.toThrow(CHANGED_SINCE_OPENED)
  })

  it("invoice: compared with what the form showed", async () => {
    const order = await work()
    const invoice = await createInvoice({ workOrderId: order.id, invoiceNumber: "STALE/1", invoiceDate: "2026-11-20", amount: "1000" })
    const version = invoiceVersion(invoice)
    const save = (amount: string, v?: string) =>
      updateInvoice({ invoiceId: invoice.id, invoiceNumber: "STALE/1", invoiceDate: "2026-11-20", dueDate: "", amount, version: v })
    expect((await save("900", version)).changed).toBe(true)
    expect((await save("900", version)).changed).toBe(false)
    await expect(save("800", version)).rejects.toThrow(CHANGED_SINCE_OPENED)
    expect((await save("800")).invoice.amountMinor).toBe(80_000)
  })
})
