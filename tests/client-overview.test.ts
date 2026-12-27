/** The company page shows the whole client: the same figures as the balance page, for that company only, and only what the reader may see. */
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const { me } = vi.hoisted(() => ({ me: { id: "co-admin", name: "Admin", email: "co-admin@test.local", role: "admin", activeOrganisationId: "" } }))
vi.mock("@/lib/session", async () => {
  const { can } = await import("@/lib/permissions")
  class PermissionError extends Error {}
  class SessionEndedError extends PermissionError {}
  return {
    PermissionError,
    SessionEndedError,
    getCurrentUser: async () => me,
    getRequestUser: () => undefined,
    requirePermission: async (p: Parameters<typeof can>[1]) => {
      if (!can(me.role, p)) throw new PermissionError("You do not have permission to do this.")
      return me
    },
    requireModule: async () => {},
    requirePart: async () => {},
  }
})
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (fn: unknown) => fn }))
vi.mock("server-only", () => ({}))

import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import * as bd from "@/lib/business-development/service"
import { ensureTestOrganisation, ensureTestUserWithOrg, TEST_ORG_ID } from "./helpers/tenant-fixture"

let client: PGlite
let db: Db
const as = (role: string, id: string) => Object.assign(me, { role, id })

/** One client from enquiry to a part payment. */
async function deal(name: string, assigneeId: string | null, minor: number, paid: number) {
  const o = { organisationId: TEST_ORG_ID }
  const [company] = await db.insert(s.bdCompanies).values({ ...o, name }).returning()
  const [service] = await db.select().from(s.bdServiceTypes).limit(1)
  const [source] = await db.select().from(s.bdLeadSources).limit(1)
  const [enquiry] = await db
    .insert(s.bdEnquiries)
    .values({ ...o, companyId: company.id, serviceTypeId: service.id, leadSourceId: source.id, enquiryDate: "2026-12-01", status: "Converted", assigneeId, createdBy: "co-admin" } as typeof s.bdEnquiries.$inferInsert)
    .returning()
  await db.insert(s.bdFollowUps).values({ ...o, enquiryId: enquiry.id, attemptNumber: 1, actualDate: "2026-12-02", outcome: "Interested", performedBy: "co-admin" })
  const key = name.replace(/\W/g, "")
  const [quote] = await db
    .insert(s.bdQuotations)
    .values({ ...o, companyId: company.id, enquiryId: enquiry.id, serviceTypeId: service.id, subtotalMinor: minor, quoteNumber: `Q-${key}`, quoteDate: "2026-12-03", amountMinor: minor, currency: "INR", status: "Accepted" } as typeof s.bdQuotations.$inferInsert)
    .returning()
  const [work] = await db
    .insert(s.bdWorkOrders)
    .values({ ...o, companyId: company.id, quotationId: quote.id, serviceTypeId: service.id, enquiryId: enquiry.id, orderNumber: `W-${key}`, agreedAmountMinor: minor, currency: "INR", status: "In Progress", assigneeId } as typeof s.bdWorkOrders.$inferInsert)
    .returning()
  const [invoice] = await db
    .insert(s.bdInvoices)
    .values({ ...o, companyId: company.id, workOrderId: work.id, invoiceNumber: `I-${key}`, invoiceDate: "2026-12-04", amountMinor: minor, currency: "INR" } as typeof s.bdInvoices.$inferInsert)
    .returning()
  const [payment] = await db
    .insert(s.bdPayments)
    .values({ ...o, companyId: company.id, paymentDate: "2026-12-05", amountMinor: paid, currency: "INR", method: "UPI", idempotencyKey: `P-${key}` } as typeof s.bdPayments.$inferInsert)
    .returning()
  await db.insert(s.bdPaymentAllocations).values({ ...o, paymentId: payment.id, invoiceId: invoice.id, amountMinor: paid } as typeof s.bdPaymentAllocations.$inferInsert)
  return { company, work }
}

let one: Awaited<ReturnType<typeof deal>>
beforeAll(async () => {
  client = new PGlite()
  db = drizzle(client, { schema: s }) as unknown as Db
  await runMigrations(db)
  setDbForTests(db)
  await ensureTestOrganisation(db)
  await ensureDefaults(db)
  me.activeOrganisationId = TEST_ORG_ID
  await ensureTestUserWithOrg(db, { id: "co-admin", email: "co-admin@test.local", name: "Admin", role: "admin" } as never)
  await ensureTestUserWithOrg(db, { id: "co-emp", email: "co-emp@test.local", name: "Emp", role: "employee" } as never)
  await ensureTestUserWithOrg(db, { id: "co-emp2", email: "co-emp2@test.local", name: "Emp 2", role: "employee" } as never)
  one = await deal("Client One", "co-emp", 100_000, 40_050)
  await deal("Client Two", null, 700_000, 700_000)
}, 120_000)
afterAll(async () => {
  setDbForTests(null as never)
  await client.close()
})

describe("everything about one client", () => {
  it("lists only that company's records, with its exact money", async () => {
    as("admin", "co-admin")
    const all = await bd.clientOverview(one.company.id)
    expect([all.quotations.total, all.work.total, all.invoices.total, all.payments.total, all.calls.length]).toEqual([1, 1, 1, 1, 1])
    expect(all.quotations.rows[0].quote.quoteNumber).toBe("Q-ClientOne")
    expect(all.work.rows[0].work.orderNumber).toBe("W-ClientOne")
    const [b] = all.invoices.balances
    expect([Number(b.amountMinor), Number(b.allocatedMinor), Number(b.outstandingMinor)]).toEqual([100_000, 40_050, 59_950])
    // Without a company the lists still have everyone's.
    expect((await bd.quotePage({})).total).toBe(2)
    expect((await bd.workPage({})).total).toBe(2)
  })

  it("an employee sees the work given to them and no payments", async () => {
    as("employee", "co-emp")
    const mine = await bd.clientOverview(one.company.id)
    expect([mine.quotations.total, mine.work.total, mine.payments.total, mine.calls.length]).toEqual([1, 1, 0, 1])
    as("employee", "co-emp2")
    const theirs = await bd.clientOverview(one.company.id)
    expect([theirs.quotations.total, theirs.work.total, theirs.invoices.total, theirs.payments.total, theirs.calls.length]).toEqual([0, 0, 0, 0, 0])
  })
})
