import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const { authState } = vi.hoisted(() => ({
  authState: { currentUser: { id: "notif-admin", name: "Admin", email: "notif-admin@example.com", role: "admin" } },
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
import { notificationFeed } from "@/lib/business-development/service"
import { notificationsFor } from "@/lib/notifications/service"
import { newestFirst, notificationSources, toAnnounce, unreadOf, type NotificationItem } from "@/lib/notifications/model"
import { today } from "@/lib/dates"
import { ensureTestUserWithOrg, TEST_ORG_ID } from "./helpers/tenant-fixture"

const item = (id: string, at: string): NotificationItem => ({ id, kind: "payment", title: id, body: "", href: "/", at })

describe("notification rules", () => {
  it("gives each role only the sources it may read", () => {
    expect(notificationSources("admin")).toEqual({ bd: true, finance: true, imports: true })
    expect(notificationSources("manager")).toEqual({ bd: true, finance: true, imports: true })
    // Employees: their own BD work only – no money, no recruitment imports.
    expect(notificationSources("employee")).toEqual({ bd: true, finance: false, imports: false })
    // Viewers read reports (so imports) but never payments or invoices.
    expect(notificationSources("viewer")).toEqual({ bd: true, finance: false, imports: true })
  })

  it("never pops up on the very first load, then only for new items, at most three at once", () => {
    const items = [item("a", "2026-12-14T10:00:00Z"), item("b", "2026-12-14T09:00:00Z")]
    expect(toAnnounce(items, null)).toEqual([])
    expect(toAnnounce(items, new Set(["a"])).map((i) => i.id)).toEqual(["b"])
    const many = ["1", "2", "3", "4", "5"].map((id) => item(id, "2026-12-14T10:00:00Z"))
    expect(toAnnounce(many, new Set())).toHaveLength(3)
  })

  it("counts unread by id and sorts newest first", () => {
    const items = newestFirst([item("old", "2026-12-10T10:00:00Z"), item("new", "2026-12-14T10:00:00Z")])
    expect(items.map((i) => i.id)).toEqual(["new", "old"])
    expect(unreadOf(items, new Set(["old"])).map((i) => i.id)).toEqual(["new"])
  })
})

describe("Business Development notification feed", () => {
  let client: PGlite
  let db: Db
  const users = [
    { id: "notif-admin", name: "Admin", email: "notif-admin@example.com", role: "admin" },
    { id: "notif-manager", name: "Manager", email: "notif-manager@example.com", role: "manager" },
    { id: "notif-employee-a", name: "Employee A", email: "notif-a@example.com", role: "employee" },
    { id: "notif-employee-b", name: "Employee B", email: "notif-b@example.com", role: "employee" },
    { id: "notif-viewer", name: "Viewer", email: "notif-viewer@example.com", role: "viewer" },
  ] as const
  const actAs = (u: (typeof users)[number]) => (authState.currentUser = { id: u.id, name: u.name, email: u.email, role: u.role })

  beforeAll(async () => {
    client = new PGlite()
    db = drizzle({ client, schema: s }) as unknown as Db
    setDbForTests(db)
    await runMigrations(db, "pglite")
    await ensureDefaults(db)
    for (const u of users) await ensureTestUserWithOrg(db, u)
    const day = today("Asia/Kolkata")
    const [companyA] = await db
      .insert(s.bdCompanies)
      .values({ organisationId: TEST_ORG_ID, name: "Notif Company A", createdBy: users[0].id })
      .returning()
    const [companyB] = await db
      .insert(s.bdCompanies)
      .values({ organisationId: TEST_ORG_ID, name: "Notif Company B", createdBy: users[0].id })
      .returning()
    const [enqA] = await db
      .insert(s.bdEnquiries)
      .values({
        organisationId: TEST_ORG_ID,
        companyId: companyA.id,
        enquiryDate: "2026-11-19",
        status: "Quoted",
        assigneeId: users[2].id,
        createdBy: users[0].id,
      })
      .returning()
    const [enqB] = await db
      .insert(s.bdEnquiries)
      .values({
        organisationId: TEST_ORG_ID,
        companyId: companyB.id,
        enquiryDate: "2026-11-19",
        status: "Quoted",
        assigneeId: users[3].id,
        createdBy: users[0].id,
      })
      .returning()
    const [quoteA] = await db
      .insert(s.bdQuotations)
      .values({
        organisationId: TEST_ORG_ID,
        quoteNumber: "NOTIF-QA",
        companyId: companyA.id,
        enquiryId: enqA.id,
        quoteDate: "2026-11-19",
        amountMinor: 100000,
        subtotalMinor: 100000,
        currency: "INR",
        status: "Accepted",
        createdBy: users[0].id,
      })
      .returning()
    await db.insert(s.bdQuotations).values({
      organisationId: TEST_ORG_ID,
      quoteNumber: "NOTIF-QB",
      companyId: companyB.id,
      enquiryId: enqB.id,
      quoteDate: "2026-11-19",
      amountMinor: 50000,
      subtotalMinor: 50000,
      currency: "INR",
      status: "Rejected",
      createdBy: users[0].id,
    })
    await db.insert(s.bdFollowUpTasks).values([
      { organisationId: TEST_ORG_ID, enquiryId: enqA.id, scheduledDate: day, nextAction: "Call A", createdBy: users[0].id },
      { organisationId: TEST_ORG_ID, enquiryId: enqB.id, scheduledDate: day, nextAction: "Call B", createdBy: users[0].id },
      { organisationId: TEST_ORG_ID, enquiryId: enqB.id, scheduledDate: "2026-01-05", nextAction: "Late call B", createdBy: users[0].id },
    ])
    const [work] = await db
      .insert(s.bdWorkOrders)
      .values({
        organisationId: TEST_ORG_ID,
        orderNumber: "NOTIF-W",
        companyId: companyA.id,
        enquiryId: enqA.id,
        quotationId: quoteA.id,
        agreedAmountMinor: 100000,
        currency: "INR",
        assigneeId: users[2].id,
        status: "In Progress",
        createdBy: users[0].id,
      })
      .returning()
    await db.insert(s.bdInvoices).values({
      organisationId: TEST_ORG_ID,
      invoiceNumber: "NOTIF-I1",
      companyId: companyA.id,
      workOrderId: work.id,
      invoiceDate: "2026-01-01",
      dueDate: "2026-01-31",
      amountMinor: 100000,
      currency: "INR",
      createdBy: users[0].id,
    })
    await db.insert(s.bdPayments).values([
      {
        organisationId: TEST_ORG_ID,
        companyId: companyA.id,
        paymentDate: day,
        amountMinor: 25000,
        currency: "INR",
        idempotencyKey: "notif-pay-manager",
        recordedBy: users[1].id,
      },
      {
        organisationId: TEST_ORG_ID,
        companyId: companyA.id,
        paymentDate: day,
        amountMinor: 7000,
        currency: "INR",
        idempotencyKey: "notif-pay-admin",
        recordedBy: users[0].id,
      },
    ])
  })

  afterAll(async () => {
    await client?.close()
  })

  it("shows finance roles payments by others, all decisions, all due work and overdue invoices", async () => {
    actAs(users[0])
    const feed = await notificationFeed()
    expect(feed.quotes.map((q) => q.number).sort()).toEqual(["NOTIF-QA", "NOTIF-QB"])
    // The admin's own payment is not news to the admin.
    expect(feed.payments.map((p) => p.amountMinor)).toEqual([25000])
    expect(feed.tasksDue).toBe(2)
    expect(feed.tasksOverdue).toBe(1)
    expect(feed.invoicesOverdue).toBe(1)
  })

  it("limits an employee to their own enquiries and shows no money", async () => {
    actAs(users[2])
    const feed = await notificationFeed()
    expect(feed.quotes.map((q) => q.number)).toEqual(["NOTIF-QA"])
    expect(feed.tasksDue).toBe(1)
    expect(feed.tasksOverdue).toBe(0)
    expect(feed.payments).toEqual([])
    expect(feed.invoicesOverdue).toBe(0)
    actAs(users[3])
    const other = await notificationFeed()
    expect(other.quotes.map((q) => q.number)).toEqual(["NOTIF-QB"])
    expect(other.tasksOverdue).toBe(1)
  })

  it("builds the bell list (what the API returns) with links and daily summaries", async () => {
    actAs(users[0])
    const items = await notificationsFor(authState.currentUser as never)
    const kinds = items.map((i) => i.kind).sort()
    expect(kinds).toEqual(["followups-due", "followups-overdue", "invoices-overdue", "payment", "quote-lost", "quote-won"])
    expect(items.find((i) => i.kind === "payment")).toMatchObject({ title: "Payment received 💰", href: "/dashboard/payments" })
    expect(items.find((i) => i.kind === "followups-due")?.title).toBe("2 BD follow-ups due today")
    actAs(users[2])
    const mine = await notificationsFor(authState.currentUser as never)
    expect(mine.map((i) => i.kind).sort()).toEqual(["followups-due", "quote-won"])
  })

  it("gives viewers decisions and due work but never payments or invoices", async () => {
    actAs(users[4])
    const feed = await notificationFeed()
    expect(feed.quotes).toHaveLength(2)
    expect(feed.payments).toEqual([])
    expect(feed.invoicesOverdue).toBe(0)
  })
})
