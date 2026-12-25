/**
 * F9, polish round 7 of 2026-12-22: what is inside the exported files. Every export route runs as in the app; dates must read as on the
 * pages ("22/12/2026"), codes as their labels, and the amounts and counts must equal what the pages' own functions give.
 */
import { PGlite } from "@electric-sql/pglite"
import { and, eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/pglite"
import ExcelJS from "exceljs"
import Papa from "papaparse"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const { who } = vi.hoisted(() => ({ who: { userId: "r7-exp", orgId: null as string | null } }))
const profile = vi.hoisted(() => ({ value: "full" }))
vi.mock("server-only", () => ({}))
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: () => unknown) => fn }))
vi.mock("next/headers", () => ({ headers: async () => new Headers() }))
vi.mock("@/lib/rate-limit", () => ({ rateLimitedResponse: async () => null }))
vi.mock("@/lib/client-profile", async (orig) => ({ ...(await orig<typeof import("@/lib/client-profile")>()), clientProfile: () => profile.value }))
vi.mock("@/lib/modules/access", async (orig) => ({ ...(await orig<typeof import("@/lib/modules/access")>()), isModuleEnabledFor: async () => true }))
vi.mock("@/db/bootstrap", async (orig) => ({ ...(await orig<typeof import("@/db/bootstrap")>()), ensureDatabase: async () => {} }))
vi.mock("@/lib/session", async () => {
  class PermissionError extends Error {}
  class SessionEndedError extends PermissionError {}
  const user = { id: "r7-exp", name: "Asha Admin", email: "r7-exp@example.com", role: "admin", get activeOrganisationId() { return who.orgId } }
  return {
    PermissionError, SessionEndedError,
    getCurrentUser: async () => user,
    getRequestUser: () => user,
    withRequestUser: async (_u: unknown, fn: () => Promise<unknown>) => fn(),
    requirePermission: async () => user,
    requireLeadTypeModule: async () => {},
  }
})

import { GET } from "@/app/api/exports/[report]/route"
import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import {
  bdOutstanding, bdPaymentsReceived, bdReport, createCompany, createEnquiry, createInvoice, createQuotation, decideQuotation, invoicePage, paymentRegister, recordPayment, updateWorkStatus,
} from "@/lib/business-development/service"
import { addDays, formatDate, monthRange, today, weekRange } from "@/lib/dates"
import { loadEngine } from "@/lib/reporting/load"
import { incomeSummary, monthly, monthlyOwedDates, monthlyRanges, weekly } from "@/lib/reporting/reports"
import { ensureTestUserWithOrg } from "./helpers/tenant-fixture"

/** The organisation that ensureDefaults gives its stages and sources. */
const TEST_ORG_ID = "00000000-0000-4000-8000-000000000001"

let client: PGlite
let db: Db
const T = today()

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  who.orgId = TEST_ORG_ID
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await ensureTestUserWithOrg(db, { id: who.userId, name: "Asha Admin", email: "r7-exp@example.com", role: "admin" }, TEST_ORG_ID)
  const org = { organisationId: TEST_ORG_ID }
  const ids: string[] = []
  for (const [leadType, name, day] of [["candidate", "Ravi", T], ["candidate", "Meera", addDays(T, -40)], ["employer", "City Hospital", T], ["hr_service", "Payroll Co", T]] as const) {
    const [stage] = await db.select().from(s.stageDefinitions).where(and(eq(s.stageDefinitions.leadType, leadType), eq(s.stageDefinitions.organisationId, TEST_ORG_ID))).limit(1)
    const [row] = await db.insert(s.leads).values({ ...org, leadType, name, externalId: `X-${name}`, enquiryDate: day, stageId: stage.id, platform: "google", nextFollowUpDate: addDays(T, 3) }).returning()
    if (leadType === "hr_service") await db.insert(s.hrServiceLeads).values({ ...org, leadId: row.id, serviceType: "Payroll", consultationDate: addDays(T, -1) } as never)
    ids.push(row.id)
  }
  const income = await db.insert(s.incomeEntries).values([
    { ...org, externalId: "I-1", incomeDate: T, incomeType: "candidate", status: "partly_paid", amount: 1000.5, currency: "INR", invoiceDate: T, relatedLeadId: ids[0] },
    { ...org, externalId: "I-2", incomeDate: T, incomeType: "hr_service", status: "paid", amount: 250, currency: "INR", invoiceDate: T },
  ]).returning()
  await db.insert(s.incomePayments).values([
    { ...org, incomeEntryId: income[0].id, paymentDate: T, amount: 400.25, currency: "INR", dedupeKey: "a" },
    { ...org, incomeEntryId: income[1].id, paymentDate: T, amount: 250, currency: "INR", dedupeKey: "b" },
  ])
  await db.insert(s.targets).values([
    { ...org, periodType: "month", periodStart: monthRange(T).from, incomeType: "all", targetAmount: 5000, currency: "INR" },
    { ...org, periodType: "quarter", periodStart: "2026-10-01", incomeType: "hr_service", targetAmount: 900, currency: "INR" },
  ])
  const { company } = await createCompany({ name: "Acme" })
  const enquiry = await createEnquiry({ companyId: company.id, enquiryDate: T, description: "HR audit" })
  const quote = await createQuotation({ enquiryId: enquiry.id, quoteDate: T, currency: "INR", items: [{ description: "Service", quantity: "1", unitPrice: "1000" }] })
  await decideQuotation({ quotationId: quote.id, status: "Sent" })
  const { order } = await decideQuotation({ quotationId: quote.id, status: "Accepted" })
  await updateWorkStatus({ workOrderId: order!.id, status: "In Progress" })
  const invoice = await createInvoice({ workOrderId: order!.id, invoiceNumber: "R7/1", invoiceDate: T, dueDate: addDays(T, 10), amount: "1000" })
  await recordPayment({
    companyId: company.id, paymentDate: T, amount: "501", currency: "INR", idempotencyKey: "r7", reference: "R7", allocations: [{ invoiceId: invoice.id, amount: "501" }],
  })
}, 60_000)
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})

const call = async (report: string, query = "") => {
  const res = await GET(new Request(`http://localhost/api/exports/${report}?${query}`), { params: Promise.resolve({ report }) })
  if (res.status !== 200) throw new Error(`${report} ${res.status}: ${await res.text()}`)
  return res
}
type Row = Record<string, string>
async function csv(report: string, query = "") {
  const body = await (await call(report, `format=csv&${query}`)).text()
  return Papa.parse<Row>(body.replace(/^\uFEFF/, ""), { header: true, skipEmptyLines: true }).data
}
/** Every sheet as rows of plain values. */
async function xlsx(report: string, query = "") {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load((await (await call(report, `format=xlsx&${query}`)).arrayBuffer()) as never)
  return Object.fromEntries(wb.worksheets.map((ws) => {
    const rows: unknown[][] = []
    ws.eachRow((r) => rows.push((r.values as unknown[]).slice(1)))
    return [ws.name, rows]
  }))
}
const engine = () => loadEngine(db, { today: T })
const REPORTS = ["weekly", "monthly", "leads", "income", "targets", "recruitment-balances", "bd-balances"]

describe("F9 dates and labels", () => {
  it.each(REPORTS.flatMap((r) => (r === "leads" ? ["candidate", "employer", "hr_service"].map((t) => [r, `type=${t}`]) : [[r, ""]])))(
    "%s %s: no computer date and no internal code in any cell, in Excel and CSV",
    async (report, query) => {
      for (const client of ["full", "recruitment"]) {
        if (client === "recruitment" && report === "bd-balances") continue
        profile.value = client
        try {
          const cells = [...Object.values(await xlsx(report, query)).flat(2), ...(await csv(report, query)).flatMap((r) => Object.values(r))]
          expect(cells.length).toBeGreaterThan(3)
          for (const c of cells) {
            expect(c, `${report}: ${String(c)}`).not.toBeInstanceOf(Date)
            expect(String(c ?? "")).not.toMatch(/\b\d{4}-\d{2}-\d{2}\b|T\d{2}:\d{2}:|^(hr_service|partly_paid|month|quarter|all|google|meta)$/)
          }
        } finally {
          profile.value = "full"
        }
      }
    },
  )

  it("the dates are the pages' own", async () => {
    const [lead] = (await csv("leads", "type=candidate")).filter((r) => r["Name"] === "Ravi")
    expect(lead).toMatchObject({ "Enquiry date": formatDate(T), "Next follow-up": formatDate(addDays(T, 3)), Platform: "Google" })
    const [income] = await csv("income")
    expect(income["Income date"]).toBe(formatDate(T))
    expect(await csv("targets")).toEqual(expect.arrayContaining([
      expect.objectContaining({ "Period type": "Month", "Period start": formatDate(monthRange(T).from), "Income type": "All income" }),
      expect.objectContaining({ "Period type": "Quarter", "Period start": "01/10/2026", "Income type": "Other HR services" }),
    ]))
    profile.value = "recruitment"
    const sheets = await xlsx("monthly").finally(() => (profile.value = "full"))
    expect(sheets["Target shortfall"].flat()).toContain(formatDate(monthRange(T).from))
  })
})

describe("F9 the figures equal the pages", () => {
  it("income: collected per record adds up to the Income page", async () => {
    const m = await engine()
    for (const [section, types] of [["recruitment", ["candidate", "employer"]], ["hr", ["hr_service"]]] as const) {
      const rows = await csv("income", `section=${section}`)
      const page = incomeSummary(m, monthRange(T), types).byCurrency.find((c) => c.currency === "INR")!
      expect(rows.reduce((n, r) => n + Number(r["Collected"]), 0)).toBeCloseTo(page.collected, 2)
    }
    const [balance] = await csv("recruitment-balances")
    expect(balance).toMatchObject({ "Income record": "I-1", Received: "400.25", Outstanding: "600.25" })
  })

  it("leads: every enquiry of the page, and only the chosen dates", async () => {
    const m = await engine()
    expect(await csv("leads", "type=candidate")).toHaveLength(m.leadsOf({ type: "candidate" }).length)
    const r = weekRange(T)
    expect(await csv("leads", `type=candidate&from=${r.from}&to=${r.to}`)).toHaveLength(m.enquiries(r, { type: "candidate" }).length)
  })

  it("Weekly and Monthly MIS: every row and total, with the Business Development part", async () => {
    const m = await engine()
    const paid = (r: Awaited<ReturnType<typeof bdReport>>) => r.finance.map((x) => ({ currency: x.currency, minor: x.paymentsReceivedMinor }))
    const wr = weekRange(T, m.settings.weekStartDay)
    const bdWeek = await bdReport(wr.from, wr.to)
    const week = weekly(m, wr, paid(bdWeek), bdWeek.finance.map((x) => ({ currency: x.currency, minor: x.outstandingMinor })))
    const rows = await csv("weekly", `week=${T}`)
    expect(rows.map((r) => [r["Metric"].trim(), Number(r["Total"])])).toEqual(week.sections.flatMap((x) => x.rows.map((r) => [r.label, Number(r.total ?? 0)])))

    const month = monthly(m, monthRange(T).from, await bdPaymentsReceived(monthlyRanges(monthRange(T).from, m.settings.fyStartMonth)), await bdOutstanding(monthlyOwedDates(monthRange(T).from)))
    const sheets = await xlsx("monthly", `month=${T.slice(0, 7)}`)
    const flat = sheets["Monthly MIS"].map((r) => r.map((c) => String(c ?? "").trim()))
    // The same label can stand in more than one section, so the rows are compared in order.
    const lines = flat.slice(-month.rows.length)
    const counted = month.rows.map((row, i) => ({ row, line: lines[i] })).filter(({ row }) => typeof row.current === "number")
    expect(counted.length).toBeGreaterThan(10)
    for (const { row, line } of counted) {
      expect(line).toContain(row.label!.trim())
      expect(line.map(Number), row.label).toContain(row.current)
    }
    const range = monthRange(T)
    const bd = await bdReport(range.from, range.to)
    const metric = (name: string) => sheets["Business Development"].find((r) => r[0] === name)?.[1]
    const inr = bd.finance.find((f) => f.currency === "INR")!
    expect(inr.paymentsReceivedMinor).toBe(50_100)
    expect(metric("Payments received (gross, net of reversals)")).toBe(501)
    expect(metric("Outstanding at period end")).toBe(inr.outstandingMinor / 100)
    expect(metric("Quotations accepted")).toBe(bd.quotations.accepted)
  })

  it("BD balances: rows and TOTAL equal the Invoices and Payments pages", async () => {
    const sheets = await xlsx("bd-balances")
    const invoices = await invoicePage({ all: true })
    const payments = await paymentRegister({ all: true })
    const total = sheets["Invoice balances"].at(-1)!
    expect(total[0]).toBe("TOTAL (INR)")
    expect(total.slice(5, 8)).toEqual([1000, 501, 499])
    expect(total[7]).toBe(invoices.rows.reduce((n, r) => n + r.outstandingMinor, 0) / 100)
    expect(sheets["Payments"].at(-1)![5]).toBe(payments.rows.reduce((n, r) => n + r.payment.amountMinor, 0) / 100)
    expect(sheets["Payments"][1][0]).toBe(formatDate(T))
  })
})
