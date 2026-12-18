import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const { authState } = vi.hoisted(() => ({
  authState: { signedOut: false, currentUser: { id: "access-admin", name: "Admin", email: "access-admin@example.com", role: "admin" } },
}))

vi.mock("@/lib/session", async () => {
  const { can } = await import("@/lib/permissions")
  class PermissionError extends Error {}
  class SessionEndedError extends PermissionError {
    constructor() {
      super("Your session has ended. Please sign in again.")
      this.name = "SessionEndedError"
    }
  }
  return {
    PermissionError,
    SessionEndedError,
    getCurrentUser: async () => (authState.signedOut ? null : authState.currentUser),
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
  addFollowUp,
  bdReport,
  companyDetail,
  createCompany,
  dashboardData,
  enquiryDetail,
  invoiceBalance,
  listCompanies,
  listEnquiries,
  listInvoices,
  listQuotes,
  listWork,
  recordPayment,
  unallocatedPayments,
  updateWorkStatus,
  workDetail,
} from "@/lib/business-development/service"
import { PermissionError } from "@/lib/session"
import { ensureTestUserWithOrg, TEST_ORG_ID } from "./helpers/tenant-fixture"
import { apiError } from "@/lib/api"

let client: PGlite
let db: Db
let companyA: typeof s.bdCompanies.$inferSelect
let companyB: typeof s.bdCompanies.$inferSelect
let enquiryA: typeof s.bdEnquiries.$inferSelect
let enquiryB: typeof s.bdEnquiries.$inferSelect
let workA: typeof s.bdWorkOrders.$inferSelect
let workB: typeof s.bdWorkOrders.$inferSelect
let invoiceA: typeof s.bdInvoices.$inferSelect
let invoiceB: typeof s.bdInvoices.$inferSelect

const users = [
  { id: "access-admin", name: "Admin", email: "access-admin@example.com", role: "admin" },
  { id: "access-manager", name: "Manager", email: "access-manager@example.com", role: "manager" },
  { id: "access-employee-a", name: "Employee A", email: "access-a@example.com", role: "employee" },
  { id: "access-employee-b", name: "Employee B", email: "access-b@example.com", role: "employee" },
  { id: "access-viewer", name: "Viewer", email: "access-viewer@example.com", role: "viewer" },
] as const

function actAs(user: (typeof users)[number]) {
  authState.currentUser = { id: user.id, name: user.name, email: user.email, role: user.role }
}

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  for (const u of users) await ensureTestUserWithOrg(db, u)
  ;[companyA] = await db
    .insert(s.bdCompanies)
    .values({ organisationId: TEST_ORG_ID, name: "DEMO Assigned Company A", createdBy: users[0].id })
    .returning()
  ;[companyB] = await db
    .insert(s.bdCompanies)
    .values({ organisationId: TEST_ORG_ID, name: "DEMO Assigned Company B", createdBy: users[0].id })
    .returning()
  ;[enquiryA] = await db
    .insert(s.bdEnquiries)
    .values({
      organisationId: TEST_ORG_ID,
      companyId: companyA.id,
      enquiryDate: "2026-11-19",
      description: "Assigned to Employee A",
      status: "Interested",
      assigneeId: users[2].id,
      createdBy: users[0].id,
    })
    .returning()
  ;[enquiryB] = await db
    .insert(s.bdEnquiries)
    .values({
      organisationId: TEST_ORG_ID,
      companyId: companyB.id,
      enquiryDate: "2026-11-19",
      description: "Assigned to Employee B",
      status: "New",
      assigneeId: users[3].id,
      createdBy: users[0].id,
    })
    .returning()

  const [quoteA] = await db
    .insert(s.bdQuotations)
    .values({
      organisationId: TEST_ORG_ID,
      quoteNumber: "ACCESS-QA",
      companyId: companyA.id,
      enquiryId: enquiryA.id,
      quoteDate: "2026-11-19",
      amountMinor: 100000,
      subtotalMinor: 100000,
      currency: "INR",
      status: "Accepted",
      createdBy: users[0].id,
    })
    .returning()
  const [quoteB] = await db
    .insert(s.bdQuotations)
    .values({
      organisationId: TEST_ORG_ID,
      quoteNumber: "ACCESS-QB",
      companyId: companyB.id,
      enquiryId: enquiryB.id,
      quoteDate: "2026-11-19",
      amountMinor: 100000,
      subtotalMinor: 100000,
      currency: "INR",
      status: "Accepted",
      createdBy: users[0].id,
    })
    .returning()
  ;[workA] = await db
    .insert(s.bdWorkOrders)
    .values({
      organisationId: TEST_ORG_ID,
      orderNumber: "ACCESS-WA",
      companyId: companyA.id,
      enquiryId: enquiryA.id,
      quotationId: quoteA.id,
      agreedAmountMinor: 100000,
      currency: "INR",
      assigneeId: users[2].id,
      status: "In Progress",
      createdBy: users[0].id,
    })
    .returning()
  ;[workB] = await db
    .insert(s.bdWorkOrders)
    .values({
      organisationId: TEST_ORG_ID,
      orderNumber: "ACCESS-WB",
      companyId: companyB.id,
      enquiryId: enquiryB.id,
      quotationId: quoteB.id,
      agreedAmountMinor: 100000,
      currency: "INR",
      assigneeId: users[3].id,
      status: "In Progress",
      createdBy: users[0].id,
    })
    .returning()
  ;[invoiceA] = await db
    .insert(s.bdInvoices)
    .values({
      organisationId: TEST_ORG_ID,
      invoiceNumber: "ACCESS-IA",
      companyId: companyA.id,
      workOrderId: workA.id,
      invoiceDate: "2026-11-19",
      amountMinor: 100000,
      currency: "INR",
      createdBy: users[0].id,
    })
    .returning()
  ;[invoiceB] = await db
    .insert(s.bdInvoices)
    .values({
      organisationId: TEST_ORG_ID,
      invoiceNumber: "ACCESS-IB",
      companyId: companyB.id,
      workOrderId: workB.id,
      invoiceDate: "2026-11-19",
      amountMinor: 100000,
      currency: "INR",
      createdBy: users[0].id,
    })
    .returning()
  const [payment] = await db
    .insert(s.bdPayments)
    .values({
      organisationId: TEST_ORG_ID,
      companyId: companyB.id,
      paymentDate: "2026-11-19",
      amountMinor: 50000,
      currency: "INR",
      idempotencyKey: "access-payment-b",
      recordedBy: users[0].id,
    })
    .returning()
  await db
    .insert(s.bdPaymentAllocations)
    .values({ organisationId: TEST_ORG_ID, paymentId: payment.id, invoiceId: invoiceB.id, amountMinor: 25000, createdBy: users[0].id })
})

afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})

describe("Business Development employee record isolation", () => {
  it("filters lists, dashboard, and reports to the active employee's assignment", async () => {
    actAs(users[2])
    expect((await listCompanies()).map((row) => row.id)).toEqual([companyA.id])
    expect((await listEnquiries()).map((row) => row.enquiry.id)).toEqual([enquiryA.id])
    expect((await listQuotes()).map((row) => row.quote.id)).toHaveLength(1)
    expect((await listWork()).map((row) => row.work.id)).toEqual([workA.id])
    expect((await listInvoices()).map((row) => row.invoice.id)).toEqual([invoiceA.id])
    expect((await unallocatedPayments()).rows).toEqual([])
    expect((await dashboardData()).counts).toMatchObject({ new: 0, interested: 1 })
    expect((await bdReport("2026-11-01", "2026-11-30")).enquiries.received).toBe(1)
  })

  it("rejects direct-ID reads for another employee's company, enquiry, work, and invoice", async () => {
    actAs(users[2])
    await expect(companyDetail(companyB.id)).rejects.toBeInstanceOf(PermissionError)
    await expect(enquiryDetail(enquiryB.id)).rejects.toBeInstanceOf(PermissionError)
    await expect(workDetail(workB.id)).rejects.toBeInstanceOf(PermissionError)
    await expect(invoiceBalance(invoiceB.id)).rejects.toBeInstanceOf(PermissionError)
  })

  it("rejects manipulated write IDs and denies employee financial operations", async () => {
    actAs(users[2])
    await expect(addFollowUp({ enquiryId: enquiryB.id, actualDate: "2026-11-19", outcome: "Connected" })).rejects.toBeInstanceOf(
      PermissionError,
    )
    await expect(updateWorkStatus({ workOrderId: workB.id, status: "In Progress" })).rejects.toBeInstanceOf(PermissionError)
    await expect(createCompany({ name: "Blocked employee company" })).rejects.toBeInstanceOf(PermissionError)
    await expect(
      recordPayment({
        companyId: companyA.id,
        paymentDate: "2026-11-19",
        amount: "1.00",
        currency: "INR",
        idempotencyKey: "employee-payment",
        allocations: [],
      }),
    ).rejects.toBeInstanceOf(PermissionError)
  })

  it("allows Manager oversight while keeping Viewers read-only", async () => {
    actAs(users[1])
    expect(await listCompanies()).toHaveLength(2)
    expect(await updateWorkStatus({ workOrderId: workB.id, status: "On Hold" })).toBe(true)
    actAs(users[4])
    expect(await listEnquiries()).toHaveLength(2)
    await expect(updateWorkStatus({ workOrderId: workA.id, status: "On Hold" })).rejects.toBeInstanceOf(PermissionError)
    await expect(createCompany({ name: "Blocked viewer company" })).rejects.toBeInstanceOf(PermissionError)
  })

  it("answers 401 (not 403) on every BD API path when the session has ended, and 403 when signed in but not allowed", async () => {
    authState.signedOut = true
    try {
      for (const call of [() => createCompany({ name: "No session" }), () => invoiceBalance(invoiceA.id)]) {
        const error = await call().catch((e: unknown) => e)
        expect((error as Error).name).toBe("SessionEndedError")
        expect(apiError(error).status).toBe(401)
      }
    } finally {
      authState.signedOut = false
    }
    actAs(users[4])
    const denied = await createCompany({ name: "Viewer denied" }).catch((e: unknown) => e)
    expect(apiError(denied).status).toBe(403)
  })

  it("applies search and the employee scope before the 300-row cap", async () => {
    // 300 newer enquiries owned by another employee fill the old post-limit window.
    await db.insert(s.bdEnquiries).values(
      Array.from({ length: 300 }, (_, i) => ({
        organisationId: TEST_ORG_ID,
        companyId: companyA.id,
        enquiryDate: "2026-12-01",
        description: `Bulk enquiry ${i}`,
        status: "New",
        assigneeId: users[3].id,
        createdBy: users[0].id,
      })),
    )
    const [needle] = await db
      .insert(s.bdEnquiries)
      .values({
        organisationId: TEST_ORG_ID,
        companyId: companyA.id,
        enquiryDate: "2024-01-01",
        description: "Unique needle beyond cap",
        status: "New",
        assigneeId: users[2].id,
        createdBy: users[0].id,
      })
      .returning()

    // A manager's search must find a match older than the newest 300 rows.
    actAs(users[0])
    expect((await listEnquiries("unique needle beyond cap")).map((row) => row.enquiry.id)).toEqual([needle.id])

    // An employee must still see their own records even when 300 newer rows belong to someone else.
    actAs(users[2])
    const visible = await listEnquiries()
    expect(visible.map((row) => row.enquiry.id)).toContain(enquiryA.id)
    expect(visible.every((row) => row.enquiry.assigneeId === users[2].id)).toBe(true)
  })
})
