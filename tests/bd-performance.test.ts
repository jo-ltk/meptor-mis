/**
 * BD performance scope: idempotent quotation decisions (mark-sent timeout false negative),
 * window-count list totals, one-context page bundles, slim dashboard/report reads, and the
 * 0058 index migration. PGlite in-memory; no production data.
 */
import fs from "node:fs"
import path from "node:path"
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { eq, sql } from "drizzle-orm"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const { authState } = vi.hoisted(() => ({
  authState: { currentUser: { id: "perf-admin", name: "Admin", email: "perf-admin@example.com", role: "admin" } },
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
    withRequestUser: async (_u: unknown, fn: () => Promise<unknown>) => fn(),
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
import { together } from "@/db/together"
import { ensureTestUserWithOrg } from "./helpers/tenant-fixture"
import {
  companyDetailPageData,
  companyPage,
  createCompany,
  createEnquiry,
  createQuotation,
  dashboardData,
  bdReport,
  decideQuotation,
  enquiriesPageData,
  enquiryDetailPageData,
  enquiryPage,
  PAGE_SIZE,
  quotePage,
  quotationStatus,
} from "@/lib/business-development/service"

let client: PGlite
let db: Db
const actAs = (role: string) => (authState.currentUser = { id: `perf-${role}`, name: role, email: `perf-${role}@example.com`, role })

async function makeQuote(name: string) {
  actAs("admin")
  const { company } = await createCompany({ name })
  const enquiry = await createEnquiry({ companyId: company.id, enquiryDate: "2026-12-01", description: `Enquiry ${name}` })
  const quote = await createQuotation({
    enquiryId: enquiry.id,
    quoteDate: "2026-12-03",
    validUntil: "2027-01-31",
    currency: "INR",
    items: [{ description: "Service", quantity: "1", unitPrice: "10000" }],
  })
  return { company, enquiry, quote }
}

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  for (const role of ["admin", "manager", "employee", "viewer"])
    await ensureTestUserWithOrg(db, { id: `perf-${role}`, name: role, email: `perf-${role}@example.com`, role })
})
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})

describe("BD performance: quotation decisions are idempotent", () => {
  it("mark sent twice succeeds once: one Sent history row, status verifiable", async () => {
    const { quote } = await makeQuote("SentTwiceCo")
    const first = await decideQuotation({ quotationId: quote.id, status: "Sent" })
    expect(first.quote.status).toBe("Draft") // pre-update row, as before
    // The timeout-retry: same decision again must be success, not an error or a duplicate.
    const retry = await decideQuotation({ quotationId: quote.id, status: "Sent" })
    expect(retry.quote.status).toBe("Sent")
    expect(await quotationStatus(quote.id)).toEqual({ status: "Sent" })
    const history = await db.select().from(s.bdQuotationHistory).where(eq(s.bdQuotationHistory.quotationId, quote.id))
    expect(history.filter((h) => h.toStatus === "Sent")).toHaveLength(1)
  })

  it("accept twice returns the same work order and creates only one", async () => {
    const { quote } = await makeQuote("AcceptTwiceCo")
    await decideQuotation({ quotationId: quote.id, status: "Sent" })
    const first = await decideQuotation({ quotationId: quote.id, status: "Accepted" })
    const retry = await decideQuotation({ quotationId: quote.id, status: "Accepted" })
    expect(first.order?.id).toBeTruthy()
    expect(retry.order?.id).toBe(first.order?.id)
    const orders = await db.select().from(s.bdWorkOrders).where(eq(s.bdWorkOrders.quotationId, quote.id))
    expect(orders).toHaveLength(1)
  })

  it("reject twice succeeds; a different decision afterwards still refuses", async () => {
    const { quote } = await makeQuote("RejectTwiceCo")
    await decideQuotation({ quotationId: quote.id, status: "Sent" })
    await decideQuotation({ quotationId: quote.id, status: "Rejected", reason: "Too dear" })
    const retry = await decideQuotation({ quotationId: quote.id, status: "Rejected", reason: "Too dear" })
    expect(retry.quote.status).toBe("Rejected")
    await expect(decideQuotation({ quotationId: quote.id, status: "Sent" })).rejects.toThrow(/already been decided/)
  })
})

describe("BD performance: list totals and page bundles", () => {
  it("window-count totals match the filtered rows (companies/enquiries/quotations)", async () => {
    await makeQuote("TotalsCo")
    actAs("admin")
    const companies = await companyPage({ search: "TotalsCo" })
    expect(companies.total).toBe(1)
    expect(companies.rows).toHaveLength(1)
    expect(companies.rows[0].enquiries).toBe(1)
    const enquiries = await enquiryPage({ search: "TotalsCo" })
    expect(enquiries.total).toBe(1)
    expect(enquiries.rows).toHaveLength(1)
    const quotes = await quotePage({ status: "Draft" })
    expect(quotes.total).toBeGreaterThanOrEqual(1)
    expect(quotes.rows.every((r) => r.quote.status === "Draft")).toBe(true)
    const none = await companyPage({ search: "NoSuchCompanyXYZ" })
    expect(none.total).toBe(0)
    expect(none.rows).toHaveLength(0)
  })

  it("keeps the same total on page 2 and back (companies/enquiries/quotations)", async () => {
    for (let i = 0; i < PAGE_SIZE + 2; i++) await makeQuote(`TwoPagesCo ${i}`)
    actAs("admin")
    for (const list of [companyPage, enquiryPage, quotePage]) {
      const first = await list({ search: "TwoPagesCo" })
      const second = await list({ search: "TwoPagesCo", cursor: first.nextCursor })
      const back = await list({ search: "TwoPagesCo", cursor: second.prevCursor })
      expect([first.total, second.total, back.total]).toEqual([PAGE_SIZE + 2, PAGE_SIZE + 2, PAGE_SIZE + 2])
      expect(second.rows).toHaveLength(2)
      expect(back.rows).toEqual(first.rows)
    }
  })

  it("reads several selects in one statement with the same values as one by one", async () => {
    const quotes = () => db.select({ quote: s.bdQuotations, work: s.bdWorkOrders }).from(s.bdQuotations).leftJoin(s.bdWorkOrders, eq(s.bdWorkOrders.quotationId, s.bdQuotations.id)).orderBy(s.bdQuotations.id)
    const items = () => db.select().from(s.bdQuotationItems).orderBy(s.bdQuotationItems.id)
    const audit = () => db.select().from(s.auditLogs).orderBy(s.auditLogs.id)
    const nothing = () => db.select().from(s.bdCompanies).where(sql`false`)
    const answers = await together(db, quotes(), items(), audit(), nothing(), sql<{ n: number }>`SELECT 7 AS n`)
    expect(answers).toEqual([await quotes(), await items(), await audit(), [], [{ n: 7 }]])
    expect(answers[0].some((x) => x.work) && answers[0].some((x) => !x.work)).toBe(true)
    expect(answers[0][0].quote.createdAt).toBeInstanceOf(Date)
  })

  it("one-context bundles return list/detail data", async () => {
    const { company, enquiry } = await makeQuote("BundleCo")
    actAs("admin")
    const list = await enquiriesPageData({ search: "BundleCo" })
    expect(list.result?.rows).toHaveLength(1)
    expect(Array.isArray(list.employees)).toBe(true)
    // A queue is shown instead of the list, so the list is not read then.
    const queue = await enquiriesPageData({ queue: "due" })
    expect(queue.tasks).toBeTruthy()
    expect(queue.result).toBeNull()
    const companyData = await companyDetailPageData(company.id)
    expect(companyData?.detail.company.id).toBe(company.id)
    expect(companyData?.services).toBeDefined()
    const enquiryData = await enquiryDetailPageData(enquiry.id)
    expect(enquiryData?.detail.enquiry.id).toBe(enquiry.id)
    expect(enquiryData?.history.rows).toBeDefined()
  })

  it("created rows keep typed values from the single-statement insert", async () => {
    const { enquiry, quote } = await makeQuote("TypedCo")
    expect(enquiry.enquiryDate).toBe("2026-12-01")
    expect(enquiry.createdAt).toBeInstanceOf(Date)
    expect(quote.quoteDate).toBe("2026-12-03")
    expect(quote.validUntil).toBe("2027-01-31")
    expect(quote.createdAt).toBeInstanceOf(Date)
  })

  it("dashboard and weekly report still aggregate after slimming", async () => {
    actAs("admin")
    const dash = await dashboardData()
    expect(dash.counts.quotesSent).toBeGreaterThanOrEqual(1)
    expect(dash.currencies).toContain("INR")
    const report = await bdReport("2026-12-01", "2026-12-31")
    expect(report.enquiries.received).toBeGreaterThanOrEqual(4)
    expect(report.quotations.created).toBeGreaterThanOrEqual(4)
    expect(report.quotations.accepted).toBe(1)
  })
})

describe("BD performance: 0058 migration", () => {
  it("is journalled, idempotent and guards the trigram section", () => {
    const sql = fs.readFileSync(path.join(process.cwd(), "drizzle/0058_bd_performance_indexes.sql"), "utf8")
    expect(sql).toContain("APPLY NOTE")
    expect(sql).toContain("bd_enquiries_org_status_date_idx")
    expect(sql).toContain("bd_companies_org_phone_norm_idx")
    expect(sql).toContain("pg_trgm unavailable")
    expect(sql.match(/CREATE INDEX IF NOT EXISTS/g)?.length).toBeGreaterThanOrEqual(10)
    const journal = JSON.parse(fs.readFileSync(path.join(process.cwd(), "drizzle/meta/_journal.json"), "utf8"))
    expect(journal.entries.some((e: { tag: string }) => e.tag === "0058_bd_performance_indexes")).toBe(true)
  })
})
