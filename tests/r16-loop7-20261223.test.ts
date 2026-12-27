/** Loop 7: CV phone extraction, named-record assistant lookup, BD global search, tick/article copy. */
import { readFileSync } from "node:fs"
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { bdRecordHref, isApprovedHref } from "@/lib/assistant/links"
import { finalPlan, heuristicPlan } from "@/lib/assistant/planner"
import { retrieve } from "@/lib/assistant/retrieve"
import { heuristicFields } from "@/lib/cv-autofill/heuristic"
import { matchReason, searchRecords, type SearchScope } from "@/lib/global-search"
import { isPlaceholderPhone, phoneProblem, phoneShapeProblem } from "@/lib/phone"
import { loadEngine } from "@/lib/reporting/load"
import { ensureTestUserWithOrg, TEST_ORG_ID } from "./helpers/tenant-fixture"

const read = (p: string) => readFileSync(p, "utf8")

describe("M1 CV phone extraction", () => {
  it("the QA fixture CV fills 6 of 6, placeholder phone copied and flagged", () => {
    const cv = [
      "Asha Verma",
      "QA Tester",
      "Test City, India",
      "qa-hunt-cv@example.com | 9999999994",
      "SUMMARY",
      "Fake CV created only for upload parsing tests.",
      "EXPERIENCE",
      "QA Tester, Example Company, 2023-2026",
      "Manual testing, Excel, reporting.",
      "EDUCATION",
      "BSc, Example University",
    ].join("\n")
    const { fields, confidence } = heuristicFields(cv)
    expect(Object.values(fields).every(Boolean)).toBe(true)
    expect(fields.phone).toBe("9999999994")
    expect(confidence.phone).toBe("low")
    // Saving it is still refused: extraction copies, validation decides.
    expect(phoneProblem("9999999994")).toMatch(/valid phone number/)
    expect(phoneShapeProblem("9999999994")).toBeNull()
    expect(isPlaceholderPhone("9999999994")).toBe(true)
  })

  it.each([
    ["Mobile: +91 98470 43210", "+91 98470 43210"],
    ["WhatsApp +91-98470-43210", "+91 98470 43210"],
    ["Phone 098470 43210", "098470 43210"],
    ["Tel: (0484) 234 5678", "(0484) 234 5678"],
    ["98470.43210", "98470.43210"],
    ["98 4704 3210", "98 4704 3210"],
    ["+91 (0)98470 43210", "98470 43210"],
    ["0044 7700 900123", "0044 7700 900123"],
  ])("extracts %s", (line, phone) => {
    expect(heuristicFields(`Asha Verma\n${line}`).fields.phone).toBe(phone)
  })

  it("prefers a real number over a placeholder", () => {
    expect(heuristicFields("Asha Verma\nCall 9000000999 or 98470 43210").fields.phone).toBe("98470 43210")
  })
})

describe("M2 named-record assistant routing", () => {
  const q = (t: string) => finalPlan(t, heuristicPlan([{ role: "user", content: t }], {}))
  it.each([
    ["Show candidate Arun Kumar", { intent: "find", leadType: "candidate", search: "Arun Kumar" }],
    ["Tell me about candidate Arun Kumar", { intent: "find", leadType: "candidate", search: "Arun Kumar" }],
    ["Show details of candidate Arun Kumar", { intent: "find", leadType: "candidate", search: "Arun Kumar" }],
    ["Candidate Arun Kumar details", { intent: "find", leadType: "candidate", search: "Arun Kumar" }],
    ["Find employer Acme Technologies", { intent: "find", leadType: "employer", search: "Acme Technologies" }],
    ["Who is Arun Kumar?", { intent: "find", search: "Arun Kumar" }],
    ["Find invoice INV-2026-123", { intent: "bd", bdKind: "invoice", search: "INV-2026-123" }],
    ["INV-2026-123", { intent: "bd", bdKind: "invoice", search: "INV-2026-123" }],
    ["QT-2026-9", { intent: "bd", bdKind: "quotation", search: "QT-2026-9" }],
  ])("%s", (question, plan) => {
    expect(q(question)).toMatchObject(plan)
    // A model plan that explains/lists instead is corrected by the question's own words.
    expect(finalPlan(question, { intent: "help" })).toMatchObject(plan)
  })

  it("lists, counts and how-tos keep their routing", () => {
    expect(q("Show all candidates")).toMatchObject({ intent: "list" })
    expect(q("Show candidates in interview stage")).toMatchObject({ intent: "list", stage: "Interview" })
    expect(q("How many candidates joined this month?")).toMatchObject({ intent: "pipeline" })
    expect(q("How do I add a candidate?")).toMatchObject({ intent: "help" })
    expect(q("Pending invoices")).toMatchObject({ intent: "bd", bdKind: "invoice", bdFilter: "pending" })
  })

  it("BD record cards link to the record, and only approved detail hrefs pass", () => {
    const id = "3f2a1c4e-1234-4abc-9def-0123456789ab"
    expect(bdRecordHref("invoice", id)).toBe(`/dashboard/invoices/${id}`)
    expect(isApprovedHref(bdRecordHref("quotation", id))).toBe(true)
    expect(isApprovedHref(`/dashboard/invoices/not-a-uuid`)).toBe(false)
    expect(isApprovedHref(`/dashboard/invoices/${id}?next=https://x`)).toBe(false)
  })
})

describe("L2/L3 form copy", () => {
  it("no green tick beside a visible (server) error", () => {
    expect(read("src/components/form/form-kit.tsx")).toContain("ok: !error && !visible && dirty && settled")
  })
  it("generated select message uses an before a vowel", () => {
    const live = read("src/components/form/live-validation.tsx")
    expect(live).toContain('Choose ${/^[aeiou]/i.test(label) ? "an" : "a"} ${lower(label)}.')
    expect(live).not.toContain("Choose a ${lower(label)}")
  })
})

describe("L1 global search finds BD documents", () => {
  let client: PGlite
  let db: Db
  const ids: Record<string, string> = {}
  const scope: SearchScope = {
    organisationId: TEST_ORG_ID,
    leadTypes: ["candidate"],
    bd: { companies: true, enquiries: true, quotations: true, workOrders: true, invoices: true, payments: true },
  }

  beforeAll(async () => {
    client = new PGlite()
    db = drizzle({ client, schema: s }) as unknown as Db
    setDbForTests(db)
    await runMigrations(db, "pglite")
    await ensureDefaults(db)
    await ensureTestUserWithOrg(db, { id: "r16-admin", name: "Admin", email: "r16@example.com", role: "admin" })
    await ensureTestUserWithOrg(db, { id: "r16-employee", name: "Employee", email: "r16e@example.com", role: "employee" })

    const [stage] = await db.select().from(s.stageDefinitions).limit(1)
    const [candidate] = await db
      .insert(s.leads)
      .values({ organisationId: TEST_ORG_ID, leadType: "candidate", name: "Arun Kumar", enquiryDate: "2026-12-20", stageId: stage.id })
      .returning({ id: s.leads.id })
    ids.candidate = candidate.id

    const [company] = await db
      .insert(s.bdCompanies)
      .values({ organisationId: TEST_ORG_ID, name: "Zebulon Traders" })
      .returning({ id: s.bdCompanies.id })
    const [enquiry] = await db
      .insert(s.bdEnquiries)
      .values({ organisationId: TEST_ORG_ID, companyId: company.id, enquiryDate: "2026-12-20", description: "Staffing", assigneeId: "r16-employee" })
      .returning({ id: s.bdEnquiries.id })
    const [quote] = await db
      .insert(s.bdQuotations)
      .values({
        organisationId: TEST_ORG_ID, quoteNumber: "QT-ZEB-1", companyId: company.id, enquiryId: enquiry.id,
        quoteDate: "2026-12-21", amountMinor: 100_000, subtotalMinor: 100_000, currency: "INR", status: "Sent",
      })
      .returning({ id: s.bdQuotations.id })
    const [work] = await db
      .insert(s.bdWorkOrders)
      .values({
        organisationId: TEST_ORG_ID, orderNumber: "WO-ZEB-1", companyId: company.id, enquiryId: enquiry.id, quotationId: quote.id,
        agreedAmountMinor: 100_000, currency: "INR", status: "In Progress", assigneeId: "r16-employee",
      })
      .returning({ id: s.bdWorkOrders.id })
    const [invoice] = await db
      .insert(s.bdInvoices)
      .values({
        organisationId: TEST_ORG_ID, invoiceNumber: "INV-ZEB-1", companyId: company.id, workOrderId: work.id,
        invoiceDate: "2026-12-22", amountMinor: 100_000, currency: "INR", status: "Issued",
      })
      .returning({ id: s.bdInvoices.id })
    const [payment] = await db
      .insert(s.bdPayments)
      .values({
        organisationId: TEST_ORG_ID, companyId: company.id, paymentDate: "2026-12-23", amountMinor: 50_000,
        currency: "INR", method: "UPI", reference: "PAY-ZEB-1", idempotencyKey: "r16-pay-1",
      })
      .returning({ id: s.bdPayments.id })
    Object.assign(ids, { company: company.id, enquiry: enquiry.id, quote: quote.id, work: work.id, invoice: invoice.id, payment: payment.id })
  }, 60_000)
  afterAll(async () => {
    setDbForTests(undefined)
    await client.close()
  })

  it("finds quotation, work order, invoice and payment by number and by company", async () => {
    for (const [query, kind, href] of [
      ["QT-ZEB-1", "quotation", `/dashboard/quotations/${ids.quote}`],
      ["WO-ZEB-1", "work_order", `/dashboard/work/${ids.work}`],
      ["INV-ZEB-1", "invoice", `/dashboard/invoices/${ids.invoice}`],
      ["PAY-ZEB-1", "payment", "/dashboard/payments"],
    ] as const) {
      const found = await searchRecords(db, scope, query)
      expect(found.map((r) => [r.kind, r.href]), query).toContainEqual([kind, href])
    }
    const byCompany = await searchRecords(db, scope, "zebulon")
    expect(byCompany.map((r) => r.kind).sort()).toEqual(
      ["company", "enquiry", "invoice", "payment", "quotation", "work_order"].sort(),
    )
  })

  it("says why a record matched when the row does not show it", async () => {
    const [byDescription] = await searchRecords(db, scope, "staffing")
    expect(byDescription).toMatchObject({ kind: "enquiry", match: "Description: Staffing" })
    expect((await searchRecords(db, scope, "zebulon")).map((r) => r.match).filter(Boolean)).toEqual([])
    expect(matchReason("nurse", "Asha Verma Candidate", [["Job role", "Staff Nurse"]])).toBe("Job role: Staff Nurse")
    expect(matchReason("98765 43210", "Asha Verma", [], { email: null, phone: "+91 9876543210" })).toBe("Phone: +91 9876543210")
    expect(matchReason("asha@example.com", "Asha Verma", [], { email: "Asha@Example.com", phone: null })).toBe("E-mail: Asha@Example.com")
    const long = matchReason("needle", "Acme", [["Description", `${"before ".repeat(40)}needle${" after".repeat(40)}`]])!
    expect(long).toMatch(/^Description: ….*needle.*…$/)
    expect(long.length).toBeLessThan(80)
  })

  it("employee scope: own chain only, no payments; switched-off kinds stay hidden", async () => {
    const employee: SearchScope = { ...scope, bd: { ...(scope.bd as object), assigneeId: "r16-employee" } as SearchScope["bd"] }
    expect((await searchRecords(db, employee, "zebulon")).map((r) => r.kind)).not.toContain("payment")
    expect((await searchRecords(db, employee, "INV-ZEB-1")).map((r) => r.kind)).toContain("invoice")
    const other: SearchScope = { ...scope, bd: { ...(scope.bd as object), assigneeId: "someone-else" } as SearchScope["bd"] }
    expect(await searchRecords(db, other, "zebulon")).toEqual([])
    const noInvoices: SearchScope = { ...scope, bd: { ...(scope.bd as object), invoices: false, payments: false } as SearchScope["bd"] }
    expect(await searchRecords(db, noInvoices, "INV-ZEB-1")).toEqual([])
  })

  it("assistant named lookup returns the candidate and the invoice record", async () => {
    const m = await loadEngine(db, { today: "2026-12-23" })
    const cand = await retrieve(db, m, { intent: "find", leadType: "candidate", search: "Arun Kumar" })
    expect(cand.records.map((r) => r.title)).toContain("Arun Kumar")
    const inv = await retrieve(db, m, { intent: "bd", bdKind: "invoice", search: "INV-ZEB-1" }, { id: "r16-admin", role: "admin", bdAllowed: true })
    expect(inv.records[0]).toMatchObject({ kind: "bd_invoice", title: "INV-ZEB-1" })
    expect(inv.records[0].link.href).toBe(`/dashboard/invoices/${ids.invoice}`)
    expect(isApprovedHref(inv.records[0].link.href)).toBe(true)
  })
})
