/**
 * TEST12: AI "total BD outstanding?" answered ₹0 / no figure against an exact ₹7,06,938.
 * Root cause: the keyword planner routed a BD money total with no entity noun to a BD
 * *company* lookup searching the literal word "BD", so nothing was retrieved and the model
 * filled in the figure. Outstanding is an issued invoice with balance > 0 (untouched,
 * overdue or partially paid — the stored status is "Issued", never "Unpaid"); draft,
 * cancelled and archived invoices are excluded, and an empty ledger still states ₹0.
 */
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { bdHeuristicPlan, heuristicPlan, isDeterministicMoneyQuestion, reconcileBdPlan } from "@/lib/assistant/planner"
import { retrieve } from "@/lib/assistant/retrieve"
import type { Plan } from "@/lib/assistant/schema"
import { loadEngine } from "@/lib/reporting/load"
import { ensureTestUserWithOrg, TEST_ORG_ID } from "./helpers/tenant-fixture"

const TODAY = "2026-11-19"
const viewer = { id: "user-admin", role: "admin" as const, bdAllowed: true }

describe("BD outstanding phrasing routes to unpaid invoices, never a company search for 'BD'", () => {
  const variants = [
    "total BD outstanding?",
    "What is the total BD outstanding amount?",
    "BD outstanding total?",
    "How much BD outstanding is there?",
    "total outstanding in BD?",
    "Business development outstanding?",
    "BD awaiting payment total?",
    "awaiting payment in BD?",
    "total BD unpaid?",
    "BD balance due?",
    "how much is outstanding from BD clients?",
    "outstanding BD invoices total",
    "issued invoices outstanding",
    "pending payments total",
    "total pending collection",
    "amount yet to collect",
    "BD receivables total",
    "total BD outstanding this month?",
  ]
  it.each(variants)("%s", (q) => {
    const plan = heuristicPlan([{ role: "user", content: q }], {})
    expect(plan).toMatchObject({ intent: "bd", bdKind: "invoice", bdFilter: "unpaid" })
    expect(plan.search).toBeUndefined()
    // A balance as of today: a period word must not shrink it to this month's invoices.
    expect(plan.period).toBeUndefined()
    expect(isDeterministicMoneyQuestion(q, plan)).toBe(true)
  })

  it("keeps company-specific and non-money BD routing intact", () => {
    const q = (t: string) => heuristicPlan([{ role: "user", content: t }], {})
    expect(q("How much does Acme owe us?")).toMatchObject({ intent: "bd", bdKind: "invoice", bdFilter: "unpaid", search: "Acme" })
    expect(q("Acme balance?")).toMatchObject({ intent: "bd", bdKind: "invoice", bdFilter: "unpaid", search: "Acme" })
    expect(q("BD overdue total?")).toMatchObject({ intent: "bd", bdKind: "invoice", bdFilter: "overdue" })
    expect(q("partially paid invoices total")).toMatchObject({
      intent: "bd",
      bdKind: "invoice",
      bdFilter: "unpaid",
      search: "Partially paid",
    })
    expect(q("Payments from Acme BD Ltd")).toMatchObject({ intent: "bd", bdKind: "payment", search: "Acme BD Ltd" })
    expect(q("BD companies")).toMatchObject({ intent: "bd", bdKind: "company" })
    expect(q("Show BD invoice INV-BD-1")).toMatchObject({ intent: "bd", bdKind: "invoice", search: "INV-BD-1" })
    expect(q("Quotations awaiting approval")).toMatchObject({ intent: "bd", bdKind: "quotation", bdFilter: "pending" })
    expect(q("pending BD enquiries")).toMatchObject({ intent: "bd", bdKind: "enquiry", bdFilter: "pending" })
    expect(q("Pending invoices")).toMatchObject({ intent: "bd", bdKind: "invoice", bdFilter: "pending" })
    // A bare money total stays "income", which reports both ledgers separately.
    expect(q("What is the total outstanding?")).toMatchObject({ intent: "income" })
    expect(q("total receivables?")).toMatchObject({ intent: "income" })
  })

  it("reconciles model plans that would retrieve no figure", () => {
    const bad: Plan[] = [
      { intent: "income", period: "this_month" },
      { intent: "bd", bdKind: "company", search: "BD", bdFilter: "unpaid" },
      { intent: "bd", bdKind: "invoice", search: "BD" },
      { intent: "bd", bdKind: "invoice", search: "total outstanding" },
      { intent: "bd", bdKind: "payment", bdFilter: "pending", period: "this_month" },
      { intent: "find", search: "BD outstanding" },
    ]
    for (const plan of bad) {
      const fixed = reconcileBdPlan("total BD outstanding?", plan)
      expect(fixed, JSON.stringify(plan)).toMatchObject({ intent: "bd", bdKind: "invoice", bdFilter: "unpaid" })
      expect(fixed.search).toBeUndefined()
      expect(fixed.period).toBeUndefined()
    }
    // A company the model resolved from context is kept.
    expect(reconcileBdPlan("total BD outstanding?", { intent: "bd", bdKind: "invoice", search: "Acme", bdFilter: "unpaid" }).search).toBe(
      "Acme",
    )
    // Non-money BD plans from the model are left alone.
    expect(reconcileBdPlan("Show BD invoice INV-BD-1", { intent: "bd", bdKind: "invoice", search: "INV-BD-1" })).toEqual({
      intent: "bd",
      bdKind: "invoice",
      search: "INV-BD-1",
    })
    expect(bdHeuristicPlan("total BD outstanding?")).toMatchObject({ bdKind: "invoice", bdFilter: "unpaid" })
  })
})

let client: PGlite
let db: Db

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await ensureTestUserWithOrg(db, { id: "user-admin", role: "admin" })
  const [company] = await db
    .insert(s.bdCompanies)
    .values({ organisationId: TEST_ORG_ID, name: "Acme BD Ltd", industry: "Manufacturing" })
    .returning({ id: s.bdCompanies.id })
  const [enquiry] = await db
    .insert(s.bdEnquiries)
    .values({
      organisationId: TEST_ORG_ID,
      companyId: company.id,
      enquiryDate: "2026-10-01",
      description: "Payroll setup",
      status: "New",
      assigneeId: "user-admin",
    })
    .returning({ id: s.bdEnquiries.id })
  const [quote] = await db
    .insert(s.bdQuotations)
    .values({
      organisationId: TEST_ORG_ID,
      quoteNumber: "QT-BD-1",
      companyId: company.id,
      enquiryId: enquiry.id,
      quoteDate: "2026-10-03",
      description: "Payroll setup",
      amountMinor: 200_000_000,
      subtotalMinor: 200_000_000,
      currency: "INR",
      status: "Accepted",
    })
    .returning({ id: s.bdQuotations.id })
  const [work] = await db
    .insert(s.bdWorkOrders)
    .values({
      organisationId: TEST_ORG_ID,
      orderNumber: "WO-BD-1",
      companyId: company.id,
      enquiryId: enquiry.id,
      quotationId: quote.id,
      description: "Payroll setup",
      agreedAmountMinor: 200_000_000,
      currency: "INR",
      startDate: "2026-10-02",
      status: "In Progress",
      assigneeId: "user-admin",
    })
    .returning({ id: s.bdWorkOrders.id })
  const invoice = async (invoiceNumber: string, amountMinor: number, status: string, extra: Record<string, unknown> = {}) => {
    const [row] = await db
      .insert(s.bdInvoices)
      .values({
        organisationId: TEST_ORG_ID,
        invoiceNumber,
        companyId: company.id,
        workOrderId: work.id,
        invoiceDate: "2026-10-10",
        dueDate: "2026-12-31",
        amountMinor,
        currency: "INR",
        status,
        ...extra,
      })
      .returning({ id: s.bdInvoices.id })
    return row.id
  }
  const pay = async (invoiceId: string, amountMinor: number, key: string) => {
    const [payment] = await db
      .insert(s.bdPayments)
      .values({
        organisationId: TEST_ORG_ID,
        companyId: company.id,
        paymentDate: "2026-10-20",
        amountMinor,
        currency: "INR",
        method: "Bank transfer",
        reference: key,
        idempotencyKey: key,
      })
      .returning({ id: s.bdPayments.id })
    await db.insert(s.bdPaymentAllocations).values({ organisationId: TEST_ORG_ID, paymentId: payment.id, invoiceId, amountMinor })
  }
  // Issued, untouched, overdue: ₹5,00,000 outstanding.
  await invoice("INV-ISSUED", 50_000_000, "Issued", { dueDate: "2026-11-01" })
  // Partially paid (₹3,00,000 invoiced, ₹93,062 collected): ₹2,06,938 outstanding.
  // Together exactly the TEST12 figure: ₹7,06,938 across 2 invoices.
  const partial = await invoice("INV-PARTIAL", 30_000_000, "Partially paid")
  await pay(partial, 9_306_200, "pay-partial")
  // None of these may enter the total.
  await invoice("INV-DRAFT", 99_999_900, "Draft")
  await invoice("INV-CANCELLED", 88_888_800, "Cancelled")
  await invoice("INV-ARCHIVED", 77_777_700, "Issued", { archivedAt: new Date() })
  const paid = await invoice("INV-PAID", 40_000_000, "Issued")
  await pay(paid, 40_000_000, "pay-full")
})
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})

async function run(plan: Plan) {
  const m = await loadEngine(db, { today: TODAY })
  return retrieve(db, m, plan, viewer)
}

describe("BD outstanding computation (issued/partial balance > 0)", () => {
  it("answers the exact TEST12 question with the exact figure", async () => {
    const plan = heuristicPlan([{ role: "user", content: "total BD outstanding?" }], {})
    const r = await run(plan)
    expect(r.summary).toContain("₹7,06,938 outstanding across 2 invoices")
    expect(r.records.map((x) => x.title).sort()).toEqual(["INV-ISSUED", "INV-PARTIAL"])
    expect(r.records.find((x) => x.title === "INV-PARTIAL")?.status?.label).toBe("Partially paid")
    expect(r.records.find((x) => x.title === "INV-ISSUED")?.status?.label).toBe("Overdue")
    expect(r.facts.outstandingTotals).toEqual([{ currency: "INR", outstanding: "₹7,06,938", invoices: 2 }])
    for (const excluded of ["INV-DRAFT", "INV-CANCELLED", "INV-ARCHIVED", "INV-PAID"]) expect(r.summary).not.toContain(excluded)
  })

  it("awaiting/pending variants and model-style generic searches give the same total", async () => {
    for (const plan of [
      { intent: "bd", bdKind: "invoice", bdFilter: "pending" },
      { intent: "bd", bdKind: "invoice", bdFilter: "unpaid", search: "BD" },
      { intent: "bd", bdKind: "invoice", search: "awaiting payment" },
      { intent: "bd", bdKind: "invoice", search: "total outstanding" },
      { intent: "bd", bdKind: "invoice", bdFilter: "unpaid", search: "Acme outstanding" },
    ] as Plan[]) {
      const r = await run(plan)
      expect(r.summary, JSON.stringify(plan)).toContain("₹7,06,938 outstanding across 2 invoices")
    }
  })

  it("overdue is only the past-due balance; partially paid is only the part-paid balance", async () => {
    expect((await run({ intent: "bd", bdKind: "invoice", bdFilter: "overdue" })).summary).toContain(
      "₹5,00,000 outstanding across 1 invoice",
    )
    const partial = await run(heuristicPlan([{ role: "user", content: "partially paid invoices total" }], {}))
    expect(partial.summary).toContain("₹2,06,938 outstanding across 1 invoice")
    expect(partial.records.map((x) => x.title)).toEqual(["INV-PARTIAL"])
  })

  it("a draft invoice looked up directly is labelled Draft, never Outstanding", async () => {
    const r = await run({ intent: "bd", bdKind: "invoice", search: "INV-DRAFT" })
    expect(r.records[0]).toMatchObject({ title: "INV-DRAFT", status: { label: "Draft" } })
  })

  it("nothing awaiting payment still states ₹0 across 0 invoices", async () => {
    const r = await run({ intent: "bd", bdKind: "invoice", bdFilter: "unpaid", search: "No Such Company" })
    expect(r.records).toHaveLength(0)
    expect(r.summary).toContain("₹0 outstanding across 0 invoices")
    expect(r.facts.outstandingTotals).toEqual([{ currency: "INR", outstanding: "₹0", invoices: 0 }])
  })

  it("the generic income answer reports the same BD figure as its own ledger", async () => {
    const r = await run({ intent: "income", period: "this_month" })
    expect(r.summary).toContain("Business Development invoice outstanding (separate ledger): ₹7,06,938")
    expect(r.summary).toContain("Recruitment-income outstanding")
    const outstanding = r.facts.outstanding as { businessDevelopmentInvoices: unknown }
    expect(outstanding.businessDevelopmentInvoices).toEqual([{ currency: "INR", outstanding: "₹7,06,938", unpaidInvoices: 2 }])
  })
})
