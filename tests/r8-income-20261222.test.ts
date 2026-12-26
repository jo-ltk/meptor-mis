/**
 * R8, final round of 2026-12-22: one definition of combined income (recruitment + HR services + Business Development payments) on every
 * page, export and report, and nothing archived in any Business Development figure. Real services and routes on in-memory PostgreSQL.
 */
import { PGlite } from "@electric-sql/pglite"
import { eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/pglite"
import Papa from "papaparse"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const { who } = vi.hoisted(() => ({ who: { userId: "r8-inc", role: "admin", bdOn: true } }))
const ORG = "00000000-0000-4000-8000-000000000001"
vi.mock("server-only", () => ({}))
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: () => unknown) => fn }))
vi.mock("next/headers", () => ({ headers: async () => new Headers() }))
vi.mock("@/lib/rate-limit", () => ({ rateLimitedResponse: async () => null }))
vi.mock("@/lib/modules/access", async (orig) => ({ ...(await orig<typeof import("@/lib/modules/access")>()), isModuleEnabledFor: async () => who.bdOn }))
vi.mock("@/db/bootstrap", async (orig) => ({ ...(await orig<typeof import("@/db/bootstrap")>()), ensureDatabase: async () => {} }))
vi.mock("@/lib/session", async () => {
  const { can } = await import("@/lib/permissions")
  class PermissionError extends Error {}
  class SessionEndedError extends PermissionError {}
  const user = {
    get id() { return who.userId },
    name: "Asha", email: "r8-inc@example.com",
    get role() { return who.role },
    activeOrganisationId: "00000000-0000-4000-8000-000000000001",
  }
  return {
    PermissionError, SessionEndedError,
    getCurrentUser: async () => user,
    getRequestUser: () => user,
    withRequestUser: async (_u: unknown, fn: () => Promise<unknown>) => fn(),
    requirePermission: async (p: Parameters<typeof can>[1]) => {
      if (!can(user.role as never, p)) throw new PermissionError("no")
      return user
    },
    requireLeadTypeModule: async () => {},
  }
})

import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { DashboardCharts } from "@/app/(app)/dashboard/dashboard-charts"
import { CombinedIncome } from "@/app/(app)/dashboard/combined-income"
import { GET } from "@/app/api/exports/[report]/route"
import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import {
  archiveBdRecord, bdOverview, bdPaymentsReceived, bdReport, createCompany, createEnquiry, createInvoice, createQuotation, dashboardData, decideQuotation,
  enquiryPage, recordPayment, reversePayment, updateWorkStatus,
} from "@/lib/business-development/service"
import { addDays, monthRange, today, weekRange } from "@/lib/dates"
import { bdReceived } from "@/lib/assistant/bd-money"
import { loadEngine } from "@/lib/reporting/load"
import { dashboardCharts, dashboardIncomeWithBd, dashboardSummary, INCOME_BASIS, incomeTrendMonths, monthly, monthlyRanges, weekly } from "@/lib/reporting/reports"
import { ensureTestUserWithOrg } from "./helpers/tenant-fixture"

let client: PGlite
let db: Db
const T = today()
const week = weekRange(T)
const month = monthRange(T)
let paid: Awaited<ReturnType<typeof sale>>

/** Enquiry to payment, as staff do it. */
async function sale(name: string, amount: string, received: string) {
  const { company } = await createCompany({ name })
  const enquiry = await createEnquiry({ companyId: company.id, enquiryDate: T, description: "Audit" })
  const quote = await createQuotation({ enquiryId: enquiry.id, quoteDate: T, currency: "INR", items: [{ description: "Service", quantity: "1", unitPrice: amount }] })
  await decideQuotation({ quotationId: quote.id, status: "Sent" })
  const { order } = await decideQuotation({ quotationId: quote.id, status: "Accepted" })
  await updateWorkStatus({ workOrderId: order!.id, status: "In Progress" })
  const invoice = await createInvoice({ workOrderId: order!.id, invoiceNumber: `${name}/1`, invoiceDate: T, dueDate: addDays(T, 10), amount })
  const payment = await recordPayment({
    companyId: company.id, paymentDate: T, amount: received, currency: "INR", idempotencyKey: name, reference: name, allocations: [{ invoiceId: invoice.id, amount: received }],
  })
  return { company, enquiry, quote, order: order!, invoice, payment }
}

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await ensureTestUserWithOrg(db, { id: who.userId, name: "Asha", email: "r8-inc@example.com", role: "admin" }, ORG)
  const [row] = await db.insert(s.incomeEntries).values({ organisationId: ORG, externalId: "I-1", incomeDate: T, incomeType: "candidate", status: "partly_paid", amount: 10, currency: "INR" }).returning()
  await db.insert(s.incomePayments).values({ organisationId: ORG, incomeEntryId: row.id, paymentDate: T, amount: 1.01, currency: "INR", dedupeKey: "a" })
  paid = await sale("Acme", "1000", "501")
}, 60_000)
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})

const engine = () => loadEngine(db, { today: T })
async function csv(report: string, query: string) {
  const res = await GET(new Request(`http://localhost/api/exports/${report}?format=csv&${query}`), { params: Promise.resolve({ report }) })
  if (res.status !== 200) throw new Error(await res.text())
  return Papa.parse<Record<string, string>>((await res.text()).replace(/^\uFEFF/, ""), { header: true, skipEmptyLines: true }).data
}
/** The combined total as every surface shows it. */
async function everywhere() {
  const m = await engine()
  const w = weekly(m, week, (await bdReport(week.from, week.to)).finance.map((x) => ({ currency: x.currency, minor: x.paymentsReceivedMinor })))
  const mo = monthly(m, month.from, await bdPaymentsReceived(monthlyRanges(month.from, m.settings.fyStartMonth)))
  const weekRow = w.sections.find((x) => x.id === "income")!.rows.find((r) => r.label.startsWith(INCOME_BASIS.all))!
  const monthRow = mo.rows.find((r) => r.label === `${INCOME_BASIS.all} (INR)`)!
  const weekCsv = (await csv("weekly", `week=${T}`)).find((r) => r["Metric"].trim().startsWith(INCOME_BASIS.all))!
  const monthCsv = (await csv("monthly", `month=${T.slice(0, 7)}`)).find((r) => r["Metric"].trim() === `${INCOME_BASIS.all} (INR)`)!
  const d = dashboardSummary(m, month)
  const card = renderToStaticMarkup(await CombinedIncome({ overview: bdOverview([month], [null]), own: d.money, base: "INR" })).replace(/<[^>]+>/g, " ")
  return { weekly: weekRow.total, monthly: monthRow.current, qtd: monthRow.qtd, ytd: monthRow.ytd, weekCsv: Number(weekCsv["Total"]), monthCsv: Number(Object.values(monthCsv)[1]), card, m, w, mo }
}

describe("R8-02 combined income", () => {
  it("₹1.01 recruitment + ₹501 BD is ₹502.01 on Dashboard, Weekly, Monthly and in both exports", async () => {
    const x = await everywhere()
    expect({ ...x, card: 0, m: 0, w: 0, mo: 0 }).toEqual({ weekly: 502.01, monthly: 502.01, qtd: 502.01, ytd: 502.01, weekCsv: 502.01, monthCsv: 502.01, card: 0, m: 0, w: 0, mo: 0 })
    for (const part of ["₹1.01", "₹501", "₹502.01"]) expect(x.card).toContain(part)
    // The parts are named, so the total can be followed.
    const labels = x.w.sections.find((s) => s.id === "income")!.rows.map((r) => r.label)
    expect(labels).toContain(`${INCOME_BASIS.bd} (INR)`)
  })

  it("the Dashboard's Income tab adds up to the same total, in its table and in this month's bar (R9-01)", async () => {
    const m = await engine()
    const months = incomeTrendMonths(month)
    const [period, ...perMonth] = await bdPaymentsReceived([month, ...months])
    const charts = dashboardCharts(m, month)
    const bd = dashboardIncomeWithBd(m, month, charts.incomeTrend, { period, months: perMonth })
    expect(bd.period).toEqual([{ currency: "INR", bd: 501, all: 502.01 }])
    expect(bd.trend).toHaveLength(charts.incomeTrend.length)
    const bar = bd.trend.at(-1) as Record<string, number>
    expect(bar.candidate_INR + bar.employer_INR + bar.hr_service_INR + bar.bd_INR).toBeCloseTo(502.01, 2)
    expect((bd.trend[0] as Record<string, number>).bd_INR).toBe(0)
    // What the card on the same page says.
    expect((await everywhere()).card).toContain("₹502.01")

    const d = { ...dashboardSummary(m, month), ...charts }
    const overview = renderToStaticMarkup(createElement(DashboardCharts, { d, bd }))
    expect(overview).toContain("Recruitment and HR income versus target")
  })

  it("a currency only Business Development was paid in is on the Income tab too", async () => {
    const m = await engine()
    const usd = [{ currency: "USD", minor: 1_000 }]
    const bd = dashboardIncomeWithBd(m, month, dashboardCharts(m, month).incomeTrend, { period: usd, months: incomeTrendMonths(month).map(() => usd) })
    expect(bd.currencies).toEqual(expect.arrayContaining(["INR", "USD"]))
    expect(bd.period.find((x) => x.currency === "USD")).toEqual({ currency: "USD", bd: 10, all: 10 })
  })

  it("the assistant's BD figure is the same number", async () => {
    const [[a], [b]] = [await bdReceived(db, [week]), await bdPaymentsReceived([week])]
    expect(a).toEqual(b)
    expect(a).toEqual([{ currency: "INR", minor: 50_100, payments: 1 }])
  })

  it("without Business Development the total says it is recruitment and HR services only", async () => {
    const m = await engine()
    const row = weekly(m, week, null).sections.find((x) => x.id === "income")!.rows.at(-1)!
    expect(row).toMatchObject({ label: expect.stringContaining(INCOME_BASIS.own), total: 1.01 })
    expect(monthly(m, month.from, null).rows.some((r) => r.label.includes("Business Development"))).toBe(false)
    who.bdOn = false
    try {
      const rows = await csv("weekly", `week=${T}`)
      expect(rows.some((r) => r["Metric"].includes("Business Development"))).toBe(false)
      expect(rows.some((r) => r["Metric"].includes(INCOME_BASIS.own))).toBe(true)
    } finally {
      who.bdOn = true
    }
  })

  it("HR services income is in the combined total, and another currency is never added to it", async () => {
    const [row] = await db.insert(s.incomeEntries).values({ organisationId: ORG, externalId: "I-HR", incomeDate: T, incomeType: "hr_service", status: "paid", amount: 250, currency: "INR" }).returning()
    await db.insert(s.incomePayments).values({ organisationId: ORG, incomeEntryId: row.id, paymentDate: T, amount: 250, currency: "INR", dedupeKey: "hr" })
    const x = await everywhere()
    expect([x.weekly, x.monthly, x.weekCsv, x.monthCsv]).toEqual([752.01, 752.01, 752.01, 752.01])
    const rows = weekly(x.m, week, [{ currency: "INR", minor: 50_100 }, { currency: "USD", minor: 1_000 }]).sections.find((s) => s.id === "income")!.rows
    expect(rows.find((r) => r.label === `${INCOME_BASIS.all} (USD)`)!.total).toBe(10)
    expect(rows.find((r) => r.label === `${INCOME_BASIS.all} (INR)`)!.total).toBe(752.01)
    expect(rows.at(-1)).toMatchObject({ total: null, label: expect.stringContaining("Not combined") })
    await db.delete(s.incomePayments).where(eq(s.incomePayments.incomeEntryId, row.id))
    await db.delete(s.incomeEntries).where(eq(s.incomeEntries.id, row.id))
  })

  it("an employee's figure covers the companies of their own records only, in both readers", async () => {
    await ensureTestUserWithOrg(db, { id: "r8-emp", name: "Emp", email: "r8-emp@example.com", role: "employee" }, ORG)
    who.userId = "r8-emp"
    who.role = "employee"
    try {
      const report = async () => (await bdReport(week.from, week.to)).finance.filter((x) => x.paymentsReceivedMinor).map((x) => x.paymentsReceivedMinor)
      const own = async () => (await bdPaymentsReceived([week]))[0].filter((x) => x.minor).map((x) => x.minor)
      expect([await report(), await own()]).toEqual([[], []])
      await db.update(s.bdEnquiries).set({ assigneeId: "r8-emp" }).where(eq(s.bdEnquiries.id, paid.enquiry.id))
      expect([await report(), await own()]).toEqual([[50_100], [50_100]])
    } finally {
      who.userId = "r8-inc"
      who.role = "admin"
    }
  })

  it("a reversed payment leaves every total", async () => {
    const extra = await sale("Reversed Ltd", "300", "300")
    expect((await everywhere()).weekly).toBe(802.01)
    await reversePayment(extra.payment.id, "Wrong amount")
    const x = await everywhere()
    expect([x.weekly, x.monthly, x.weekCsv]).toEqual([502.01, 502.01, 502.01])
  })
})

describe("R8-07 archived records are in no figure", () => {
  it("an archived enquiry leaves Weekly 'received', the BD home and the list together", async () => {
    const { company } = await createCompany({ name: "Archive Me" })
    const e = await createEnquiry({ companyId: company.id, enquiryDate: T, description: "To archive" })
    const read = async () => {
      const [report, home, list] = [await bdReport(week.from, week.to), await dashboardData(), await enquiryPage({})]
      return [report.enquiries.received, home.charts.pipeline[0].total, list.rows.length]
    }
    const before = await read()
    await archiveBdRecord({ kind: "enquiry", id: e.id, reason: "duplicate" } as never)
    expect(await read()).toEqual(before.map((n) => n - 1))
  })

  it("nothing of an archived company is counted, even a record that was left active under it", async () => {
    const left = await sale("Left Behind", "700", "700")
    const all = async () => {
      const [r, home, [received]] = [await bdReport(week.from, week.to), await dashboardData(), await bdPaymentsReceived([week])]
      const inr = r.finance.find((x) => x.currency === "INR")!
      return {
        received: r.enquiries.received, sent: r.quotations.sent, work: r.work.inProgress, invoices: r.invoices.issued,
        invoiced: inr.invoicedMinor, collected: inr.collectedMinor, payments: inr.paymentsReceivedMinor, minor: received[0].minor,
        pipeline: home.charts.pipeline.map((x) => x.total), financial: home.financial,
      }
    }
    const withIt = await all()
    // Only the company row: the state a record created during the archive, or before cascades existed, is in.
    await db.update(s.bdCompanies).set({ archivedAt: new Date(), archivedBy: who.userId, archiveReason: "test" }).where(eq(s.bdCompanies.id, left.company.id))
    const without = await all()
    expect(without).toMatchObject({
      received: withIt.received - 1, sent: withIt.sent - 1, work: withIt.work - 1, invoices: withIt.invoices - 1,
      invoiced: withIt.invoiced - 70_000, collected: withIt.collected - 70_000, payments: withIt.payments - 70_000, minor: withIt.minor - 70_000,
    })
    expect(without.pipeline[0]).toBe(withIt.pipeline[0] - 1)
    expect(without.financial[0].invoicedMinor).toBe(withIt.financial[0].invoicedMinor - 70_000)
  })

  it("a quotation counts as rejected on the day it was rejected, like sent and accepted", async () => {
    const { company } = await createCompany({ name: "Old Quote" })
    const e = await createEnquiry({ companyId: company.id, enquiryDate: addDays(T, -40), description: "Old" })
    const q = await createQuotation({ enquiryId: e.id, quoteDate: addDays(T, -40), currency: "INR", items: [{ description: "x", quantity: "1", unitPrice: "5" }] })
    await decideQuotation({ quotationId: q.id, status: "Sent" })
    const before = (await bdReport(week.from, week.to)).quotations.rejected
    await decideQuotation({ quotationId: q.id, status: "Rejected", reason: "Price" } as never)
    expect((await bdReport(week.from, week.to)).quotations.rejected).toBe(before + 1)
  })

  it("saving the same work status again writes no history line", async () => {
    const count = async () => (await db.select().from(s.bdWorkHistory).where(eq(s.bdWorkHistory.workOrderId, paid.order.id))).length
    const before = await count()
    await updateWorkStatus({ workOrderId: paid.order.id, status: "In Progress" })
    expect(await count()).toBe(before)
  })
})
