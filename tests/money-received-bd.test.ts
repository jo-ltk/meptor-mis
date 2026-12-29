/**
 * Live bug of 2026-12-30: a ₹10,000 UPI payment on a Business Development invoice showed on the client page and in Income, but
 * "Money received" and the money goal on Dashboard, Weekly MIS and Monthly MIS said ₹0. Real services and routes on in-memory
 * PostgreSQL; hand totals in paise.
 */
import { PGlite } from "@electric-sql/pglite"
import { eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/pglite"
import Papa from "papaparse"
import type { ReactElement } from "react"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const ORG = "00000000-0000-4000-8000-000000000001"
vi.mock("server-only", () => ({}))
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: () => unknown) => fn }))
vi.mock("next/headers", () => ({ headers: async () => new Headers() }))
vi.mock("@/lib/rate-limit", () => ({ rateLimitedResponse: async () => null }))
vi.mock("@/lib/modules/access", async (orig) => ({
  ...(await orig<typeof import("@/lib/modules/access")>()),
  isModuleEnabledFor: async () => true,
  isPartEnabledFor: async () => true,
}))
vi.mock("@/db/bootstrap", async (orig) => ({ ...(await orig<typeof import("@/db/bootstrap")>()), ensureDatabase: async () => {} }))
vi.mock("@/lib/session", () => {
  class PermissionError extends Error {}
  class SessionEndedError extends PermissionError {}
  const user = { id: "mr-admin", name: "Asha", email: "mr@example.com", role: "admin", activeOrganisationId: "00000000-0000-4000-8000-000000000001" }
  return {
    PermissionError, SessionEndedError,
    getCurrentUser: async () => user,
    getRequestUser: () => user,
    withRequestUser: async (_u: unknown, fn: () => Promise<unknown>) => fn(),
    requirePermission: async () => user,
    requireLeadTypeModule: async () => {},
  }
})

import { PeriodPulse } from "@/app/(app)/dashboard/period-pulse"
import { GET } from "@/app/api/exports/[report]/route"
import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import {
  bdOverview, bdPaymentsReceived, bdReport, createCompany, createEnquiry, createInvoice, createQuotation, decideQuotation, recordPayment,
  reversePayment, updateWorkStatus,
} from "@/lib/business-development/service"
import { addDays, monthRange, today, weekRange, type Range } from "@/lib/dates"
import { loadEngine } from "@/lib/reporting/load"
import {
  dashboardCharts, dashboardIncomeWithBd, INCOME_BASIS, incomeTrendMonths, monthly, monthlyRanges, platformSummary, previousRange, weekly,
} from "@/lib/reporting/reports"
import { ensureTestUserWithOrg } from "./helpers/tenant-fixture"

let client: PGlite
let db: Db
const T = today()
const week = weekRange(T)
const month = monthRange(T)
const day: Range = { from: T, to: T }
const OLD = addDays(T, -400)

/** Recruitment ₹2,000.50 + HR ₹300.25 + BD ₹10,000.00. The ₹1 reversed payment and the old one count nowhere. */
const HAND = 12_300.75
const TARGET = 20_000

async function sale(name: string, received: string, method: string) {
  const { company } = await createCompany({ name })
  const enquiry = await createEnquiry({ companyId: company.id, enquiryDate: T, description: "Audit" })
  const quote = await createQuotation({ enquiryId: enquiry.id, quoteDate: T, currency: "INR", items: [{ description: "Service", quantity: "1", unitPrice: received }] })
  await decideQuotation({ quotationId: quote.id, status: "Sent" })
  const { order } = await decideQuotation({ quotationId: quote.id, status: "Accepted" })
  await updateWorkStatus({ workOrderId: order!.id, status: "In Progress" })
  const invoice = await createInvoice({ workOrderId: order!.id, invoiceNumber: `${name}/1`, invoiceDate: T, dueDate: addDays(T, 10), amount: received })
  return recordPayment({
    companyId: company.id, paymentDate: T, amount: received, currency: "INR", method, idempotencyKey: name, reference: name, allocations: [{ invoiceId: invoice.id, amount: received }],
  })
}

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await ensureTestUserWithOrg(db, { id: "mr-admin", name: "Asha", email: "mr@example.com", role: "admin" }, ORG)
  for (const [externalId, incomeType, amount] of [["I-R", "candidate", 2000.5], ["I-H", "hr_service", 300.25]] as const) {
    const [row] = await db.insert(s.incomeEntries).values({ organisationId: ORG, externalId, incomeDate: T, incomeType, status: "paid", amount, currency: "INR" }).returning()
    await db.insert(s.incomePayments).values({ organisationId: ORG, incomeEntryId: row.id, paymentDate: T, amount, currency: "INR", dedupeKey: externalId })
  }
  await db.insert(s.targets).values({ organisationId: ORG, periodStart: month.from, incomeType: "candidate", targetAmount: TARGET, currency: "INR" })
  await sale("Live", "10000", "UPI")
  const one = await sale("OneRupee", "1", "Cash")
  await reversePayment(one.id, "Entered by mistake")
  const old = await sale("Old", "777.77", "Cash")
  await db.update(s.bdPayments).set({ paymentDate: OLD }).where(eq(s.bdPayments.id, old.id))
}, 60_000)
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})

/** The first screen of Dashboard / Weekly MIS / Monthly MIS, as the page builds it. */
async function pulse(range: Range) {
  const engine = await loadEngine(db, { today: T })
  const ctx = { engine, today: T, range, preset: "this_month", imports: [], canImport: false, user: { id: "mr-admin", role: "admin" } }
  const bd = bdPaymentsReceived([range]).then((x) => x[0])
  const el = (await PeriodPulse({
    ctx: ctx as never, range, summary: platformSummary(engine, range), noun: "period", withBd: true, bd,
  } as never)) as ReactElement<{ goal: { got: number; goal: number }; before: number; trend: { from: string; received: number }[] }>
  const { goal, before, trend } = el.props
  return { received: goal.got, goal: goal.goal, before, thisMonth: trend.find((x) => x.from === month.from)?.received }
}
async function csv(report: string, query: string) {
  const res = await GET(new Request(`http://localhost/api/exports/${report}?format=csv&${query}`), { params: Promise.resolve({ report }) })
  if (res.status !== 200) throw new Error(await res.text())
  return Papa.parse<Record<string, string>>((await res.text()).replace(/^\uFEFF/, ""), { header: true, skipEmptyLines: true }).data
}

describe("Money received includes Business Development", () => {
  it("shows the hand total on every screen and export", async () => {
    const [now, wk, mo] = [await pulse(day), await pulse(week), await pulse(month)]
    const m = await loadEngine(db, { today: T })
    const all = `${INCOME_BASIS.all} (INR)`
    const w = weekly(m, week, (await bdReport(week.from, week.to)).finance.map((x) => ({ currency: x.currency, minor: x.paymentsReceivedMinor })))
    const monthlyRep = monthly(m, month.from, await bdPaymentsReceived(monthlyRanges(month.from, m.settings.fyStartMonth)))
    const overview = (await bdOverview([month, ...incomeTrendMonths(month)], [null]))!
    const charts = dashboardIncomeWithBd(m, month, dashboardCharts(m, month).incomeTrend, { period: overview.received[0], months: overview.received.slice(1) })
    const shown = {
      dashboardNow: now.received,
      dashboardWeek: wk.received,
      dashboardMonth: mo.received,
      goalReceived: mo.received,
      goalChartThisMonth: mo.thisMonth,
      weeklyTable: w.sections.find((x) => x.id === "income")!.rows.find((r) => r.label.startsWith(INCOME_BASIS.all))!.total,
      monthlyTable: monthlyRep.rows.find((r) => r.label === all)!.current,
      incomeCharts: charts.period.find((x) => x.currency === "INR")!.all,
      weeklyExport: Number((await csv("weekly", `week=${T}`)).find((r) => r["Metric"].trim().startsWith(INCOME_BASIS.all))!["Total"]),
      monthlyExport: Number(Object.values((await csv("monthly", `month=${T.slice(0, 7)}`)).find((r) => r["Metric"].trim() === all)!)[1]),
    }
    console.log("shown", shown)
    expect(shown).toEqual(Object.fromEntries(Object.keys(shown).map((k) => [k, HAND])))
    expect(mo.goal).toBe(TARGET)
  })

  it("compares with the period before on the same basis", async () => {
    const prev = previousRange(month)
    const [now] = await bdPaymentsReceived([prev])
    expect((await pulse(month)).before).toBe((now[0]?.minor ?? 0) / 100)
    // The old payment is counted in its own period, and only there.
    expect((await pulse({ from: OLD, to: OLD })).received).toBe(777.77)
  })
})
