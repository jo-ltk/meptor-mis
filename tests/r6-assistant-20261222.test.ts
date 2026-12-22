/**
 * R6-02 (22 Dec 2026): "employers, candidates in total and today, quotes sent and accepted" was answered "not available", Sent 1.
 * Every question here goes through POST /api/assistant itself. The model is a stand-in that plans wrongly and phrases wrongly; the
 * expected figures come from the functions the dashboard, Weekly, Monthly, Follow-ups and register pages call.
 */
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { and, eq } from "drizzle-orm"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({
  user: { id: "r6-admin", name: "Admin", email: "r6-admin@example.com", role: "admin", orgRole: "admin", activeOrganisationId: null as string | null },
  modules: ["recruitment", "hr-services", "business-development"] as string[],
  plan: null as object | null,
  calls: 0,
}))
vi.mock("server-only", () => ({}))
vi.mock("@/lib/session", async () => {
  const { can } = await import("@/lib/permissions")
  const { AsyncLocalStorage } = await import("node:async_hooks")
  const bound = new AsyncLocalStorage<unknown>()
  class PermissionError extends Error {}
  return {
    PermissionError,
    SessionEndedError: PermissionError,
    ModuleDisabledError: PermissionError,
    getCurrentUser: async () => h.user,
    getRequestUser: () => bound.getStore(),
    withRequestUser: (user: unknown, fn: () => Promise<unknown>) => bound.run(user, fn),
    requirePermission: async (p: Parameters<typeof can>[1]) => {
      if (!can(h.user.role, p)) throw new PermissionError("No permission")
      return h.user
    },
  }
})
vi.mock("@/lib/modules/access", () => ({
  enabledModulesFor: async () => h.modules,
  isModuleEnabledFor: async (_: unknown, id: string) => h.modules.includes(id),
  isPartEnabledFor: async () => true,
}))
vi.mock("@/lib/assistant/rate-limit", () => ({ rateLimit: () => ({ ok: true }), dbRateLimit: async () => ({ ok: true }) }))
vi.mock("@/lib/assistant/openrouter", async (original) => ({
  ...(await original<typeof import("@/lib/assistant/openrouter")>()),
  openRouterConfig: () => ({}),
  complete: async () => {
    h.calls++
    if (!h.plan) throw new Error("no model")
    return { text: JSON.stringify(h.plan) }
  },
  stream: async function* () {
    h.calls++
    yield "Employers: not available. Sent: 1."
  },
}))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (fn: unknown) => fn }))

import { POST } from "@/app/api/assistant/route"
import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { figureQuestion } from "@/lib/assistant/figure-question"
import {
  bdReport,
  createCompany,
  createEnquiry,
  createQuotation,
  decideQuotation,
  followUpsOverview,
  workPage,
} from "@/lib/business-development/service"
import { addDays, formatDate, monthRange, today, weekRange } from "@/lib/dates"
import { formatMoney } from "@/lib/format"
import { presetRange } from "@/lib/period"
import type { MisEngine } from "@/lib/reporting/engine"
import { loadEngine } from "@/lib/reporting/load"
import { dashboardSummary, monthly, weekly } from "@/lib/reporting/reports"
import { ensureTestUserWithOrg, TEST_ORG_ID } from "./helpers/tenant-fixture"

let client: PGlite
let db: Db
let m: MisEngine
const T = today()

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await ensureTestUserWithOrg(db, { id: h.user.id, name: "Admin", email: h.user.email, role: "admin" })
  await db
    .insert(s.organisationSettings)
    .values({ organisationId: TEST_ORG_ID, aiEnabled: true })
    .onConflictDoUpdate({ target: s.organisationSettings.organisationId, set: { aiEnabled: true } })
  const first = async (type: string) =>
    (await db.select().from(s.stageDefinitions).where(and(eq(s.stageDefinitions.leadType, type), eq(s.stageDefinitions.rank, 1))))[0].id
  const [candidate, employer, hr] = [await first("candidate"), await first("employer"), await first("hr_service")]
  const lead = (leadType: string, stageId: number, name: string, enquiryDate: string, platform = "other", nextFollowUpDate: string | null = null) => ({
    organisationId: TEST_ORG_ID, leadType, stageId, name, enquiryDate, platform, nextFollowUpDate,
  })
  const rows = await db
    .insert(s.leads)
    .values([
      lead("candidate", candidate, "C1", T, "google", T),
      lead("candidate", candidate, "C2", T, "meta", addDays(T, -3)),
      lead("candidate", candidate, "C3", addDays(T, -400), "google", addDays(T, 3)),
      lead("candidate", candidate, "C4", addDays(T, -35)),
      lead("candidate", candidate, "C5", addDays(T, -800)),
      lead("employer", employer, "E1", T, "meta"),
      lead("employer", employer, "E2", addDays(T, -40)),
      lead("employer", employer, "E3", addDays(T, -500)),
      lead("hr_service", hr, "H1", addDays(T, -1), "google"),
    ])
    .returning()
  const e1 = rows.find((r) => r.name === "E1")!.id
  await db.insert(s.vacancies).values([
    { organisationId: TEST_ORG_ID, employerLeadId: e1, title: "Welder", positions: 4, openedDate: T },
    { organisationId: TEST_ORG_ID, employerLeadId: e1, title: "Fitter", positions: 2, openedDate: addDays(T, -9) },
    { organisationId: TEST_ORG_ID, employerLeadId: e1, title: "Clerk", positions: 1, openedDate: addDays(T, -9), closedDate: T, status: "closed" },
  ])
  await db.insert(s.targets).values({
    organisationId: TEST_ORG_ID, periodType: "month", periodStart: monthRange(T).from, incomeType: "candidate", targetAmount: 100000, currency: "INR",
  })
  await db.insert(s.adSpend).values({ organisationId: TEST_ORG_ID, platform: "google", periodStart: monthRange(T).from, amount: 3100, currency: "INR" })

  const { company } = await createCompany({ name: "R6 Works" })
  const enquiry = await createEnquiry({ companyId: company.id, enquiryDate: T, description: "Payroll" })
  const enquiryId = enquiry.id
  const quote = async () =>
    (await createQuotation({ enquiryId, quoteDate: T, currency: "INR", items: [{ description: "Fee", quantity: "1", unitPrice: "1000" }] })).id
  // Four quotations: three marked as sent, two of those since accepted, so only one still has the status "Sent".
  const [a, b, c] = [await quote(), await quote(), await quote()]
  await quote()
  for (const id of [a, b, c]) await decideQuotation({ quotationId: id, status: "Sent" })
  for (const id of [a, b]) await decideQuotation({ quotationId: id, status: "Accepted" })
  await db.insert(s.bdFollowUpTasks).values({
    organisationId: TEST_ORG_ID, enquiryId, scheduledDate: addDays(T, -2), nextAction: "Call", status: "Pending",
  })
  m = await loadEngine(db, { today: T })
}, 120_000)
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})
beforeEach(() => {
  h.plan = null
  h.calls = 0
  h.user.role = "admin"
  h.modules = ["recruitment", "hr-services", "business-development"]
})

async function ask(...turns: string[]) {
  const messages = turns.flatMap((content, i) => (i ? [{ role: "assistant", content: "ok" }, { role: "user", content }] : [{ role: "user", content }]))
  const res = await POST(new Request("http://localhost/api/assistant", { method: "POST", body: JSON.stringify({ messages }) }))
  const events = (await res.text()).trim().split("\n").map((l) => JSON.parse(l) as { t: string; text?: string; message?: string })
  expect(events.filter((e) => e.t === "error" || e.t === "notice")).toEqual([])
  return events.filter((e) => e.t === "delta").map((e) => e.text).join("")
}
/** What the dashboard shows for a period. */
const kpi = (p: Parameters<typeof presetRange>[0]) => dashboardSummary(m, presetRange(p, T, m.settings.weekStartDay, m.settings.fyStartMonth))
const week = () => weekRange(T, m.settings.weekStartDay)

/** Plans a model has been seen to return, or plausibly returns, for such questions. */
const WRONG_PLANS: (object | null)[] = [
  null,
  { intent: "bd", bdKind: "quotation", search: "sent" },
  { intent: "find", search: "candidates today" },
  { intent: "overview", period: "this_month" },
  { intent: "list", leadType: "candidate", stage: "New Enquiry", from: T, to: T },
]
async function always(question: string, ...wanted: (string | RegExp)[]) {
  for (const plan of WRONG_PLANS) {
    h.plan = plan
    const text = await ask(question)
    for (const w of wanted) expect(text, `${question}\n${text}`).toMatch(w instanceof RegExp ? w : new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))
    expect(text).not.toMatch(/not available/i)
  }
  expect(h.calls, "no model may plan or phrase a figure").toBe(0)
}

describe("R6-02 the assistant's figures are the pages' figures", () => {
  it("the fixture matches the reported state", async () => {
    expect(m.leadsOf({ type: "employer" })).toHaveLength(3)
    expect(m.leadsOf({ type: "candidate" })).toHaveLength(5)
    expect((await bdReport("2000-01-01", T)).quotations).toMatchObject({ created: 4, sent: 3, accepted: 2 })
    expect(await db.select().from(s.bdQuotations).where(eq(s.bdQuotations.status, "Sent"))).toHaveLength(1)
  })

  it.each([
    "How many employers, candidates in total and today, quotes sent and accepted, and what is the income?",
    "Total employers, total candidates, candidates today, quotations sent, quotations accepted, income collected",
    "Give me employers and candidates total and today, quotes sent, quotes accepted and total income",
    "employers? candidates? sent quotes? accepted quotes? income?",
  ])("answers every part of: %s", async (question) => {
    const bd = (await bdReport("2000-01-01", T)).quotations
    const d = kpi("fytd")
    await always(
      question,
      /\*\*Employers:\*\* .*3 in total/,
      /\*\*Candidates:\*\* .*5 in total/,
      `${d.kpis.candidateEnquiries.value} in the financial year to date`,
      new RegExp(`Quotes sent:\\*\\* ${bd.sent} `),
      new RegExp(`Quotes accepted:\\*\\* ${bd.accepted} `),
      new RegExp(`Recruitment income collected:\\*\\* .*${formatMoney(d.money[0].collected, "INR").replace(/[₹$]/g, ".")}`),
    )
  })

  it("candidates and employers: total, today and the dashboard's own period, each labelled", async () => {
    const k = kpi("fytd").kpis
    for (const [q, title, n, day, fy] of [
      ["How many candidates?", "Candidates", 5, 2, k.candidateEnquiries.value],
      ["total number of candidates", "Candidates", 5, 2, k.candidateEnquiries.value],
      ["How many employers are there in total?", "Employers", 3, 1, k.employerEnquiries.value],
      ["What is the total employer count on the dashboard", "Employers", 3, 1, k.employerEnquiries.value],
    ] as const)
      await always(q, `**${title}:** ${n} in total, any enquiry date`, `${day} dated today (${formatDate(T)})`, `${fy} in the financial year to date`, "as on the dashboard")
    await always("How many candidates today?", "**Candidates:** 2 dated today", "5 in total")
    await always("candidates and employers today", "**Candidates:** 2 dated today", "**Employers:** 1 dated today")
  })

  it("week and month equal the Weekly and Monthly MIS", async () => {
    const w = weekly(m, week())
    const inWeek = (id: string) => w.sections.find((x) => x.id === id)!.rows[0].total
    await always("How many candidates and employers this week?", `**Candidates:** ${inWeek("candidate")} dated this week`, `**Employers:** ${inWeek("employer")} dated this week`)
    const month = monthly(m, monthRange(T).from)
    const totals = month.rows.filter((r) => /^Total enquiries|enquiries$/i.test(r.label ?? "")).map((r) => r.current)
    const n = kpi("this_month").kpis.candidateEnquiries.value
    expect(totals).toContain(n)
    await always("number of candidates this month", `**Candidates:** ${n} dated this month`)
    const bd = (await bdReport(week().from, week().to)).quotations
    await always("How many quotes did we send this week?", `**Quotes sent:** ${bd.sent} this week`)
    await always("quotes sent and accepted this week", new RegExp(`Quotes sent:\\*\\* ${bd.sent} this week`), new RegExp(`Quotes accepted:\\*\\* ${bd.accepted} this week`))
  })

  it("dates belong to the figure they were said with", async () => {
    await always("Total candidates and quotes sent this week", /Candidates:\*\* 5 in total.*dated this week/, /Quotes sent:\*\* 3 this week/)
    await always("candidates this week and employers in total", /Candidates:\*\* \d dated this week/, /Employers:\*\* 3 in total/)
    const [from, to] = [addDays(T, -45), addDays(T, -30)]
    const n = m.enquiries({ from, to }, { type: "candidate" }).length
    await always(`how many candidates from ${from} to ${to}`, `**Candidates:** ${n} dated`)
  })

  it("splits by source like the dashboard", async () => {
    await always("How many candidates by platform?", "5 in total, any enquiry date (Google 2, Meta 1, Other 2)")
    await always("candidates from Google in total", "2 from Google in total")
    const p = kpi("this_month").platformTotals
    await always("leads by source this month", `(Google ${p[0].enquiries}, Meta ${p[1].enquiries}, Other ${p[2].enquiries})`)
    await always("google vs meta leads this month", `(Google ${p[0].enquiries}, Meta ${p[1].enquiries}, Other ${p[2].enquiries})`)
  })

  it("income, outstanding and target", async () => {
    const d = kpi("this_month")
    await always("What is the total income?", "**Recruitment income collected:** ₹0 in total", "₹0 in the financial year to date", /\*\*BD payments:\*\* ₹\S+ received in \d+ payments? in total.*separate ledger from recruitment income/)
    await always("how much income this month", `**Recruitment income collected:** ${formatMoney(d.money[0].collected, "INR")} this month`, /\*\*BD payments:\*\* .* this month/)
    // One lead type's money, or a question that already asks for the payments, gets no second figure.
    h.plan = null
    expect(await ask("candidate income this month")).toMatch(/Candidate recruitment – income collected/)
    expect(await ask("candidate income this month")).not.toContain("BD payments")
    expect((await ask("income and payments this month")).match(/BD payments/g)).toHaveLength(1)
    await always("What is our target achievement this month?", `**Target achievement:** 0.0% (₹0 of ${formatMoney(d.money[0].target, "INR")}) this month`)
    await always("how much is outstanding?", /Recruitment income outstanding:\*\* ₹0 as of/, /BD invoices outstanding:\*\* ₹0 as of/)
  })

  it("follow-ups and vacancies equal their pages", async () => {
    const bd = await followUpsOverview({ today: T, days: 7 })
    const overdue = m.followUpsOverdueNow().length + bd.overdue
    expect(overdue).toBe(2)
    await always("How many follow-ups are overdue?", `**Overdue follow-ups:** ${overdue} overdue now (1 recruitment, 1 Business Development)`)
    await always("follow-ups due today", /\b1 due today/)
    await always("how many follow ups are pending", "2 overdue now", "1 due today", "2 due in the next 7 days")
    await always("How many open vacancies?", "**Open vacancies:** 2 open now for 6 positions")
    await always("vacancies open and closed", "2 open now", "1 closed")
    await always("total vacancies", "3 in total")
  })

  it("the other Business Development figures and ad spend", async () => {
    await always("how many quotations are there?", "4 created, 3 marked as sent, 2 accepted, 0 rejected in total")
    await always("how many quotes are expired", "**Quotes expired:** 0 at that status now")
    await always("How many companies, BD enquiries, work orders, invoices and payments?", "**BD companies:** 1 in total", "**BD enquiries:** 1 in total", `**Work orders:** ${(await workPage()).total} in total`, "**BD invoices:** 0 in total", "**BD payments:** ₹0 received in 0 payments")
    await always("google ad spend this month", "Google ₹3,100")
    await always("how much did we spend on google ads this month", "**Ad spend:** ₹3,100 this month", "Google ₹3,100")
  })

  it("a summary gives the headline figures without a model", async () => {
    const k = kpi("fytd").kpis
    await always("show me the dashboard summary", `${k.candidateEnquiries.value} in the financial year to date`, "**Open vacancies:** 2", "**Quotations:** 4 created, 3 marked as sent, 2 accepted")
    await always("how are we doing this month", `**Candidates:** ${kpi("this_month").kpis.candidateEnquiries.value} dated this month`)
    await always("what are today's numbers", "**Candidates:** 2 dated today")
    await always("Show me the weekly MIS report", "dated this week", "3 marked as sent")
  })

  it("a follow-up question keeps what it does not repeat", async () => {
    expect(await ask("How many candidates in total?", "what about today?")).toMatch(/^\*\*Candidates:\*\* 2 dated today/)
    expect(await ask("How many candidates this week?", "and employers?")).toMatch(/^\*\*Employers:\*\* \d dated this week/)
    expect(await ask("quotes sent this month", "and accepted?")).toMatch(/^\*\*Quotes accepted:\*\* 2 this month/)
  })

  it("says what is not allowed for that figure only", async () => {
    h.modules = ["recruitment", "hr-services"]
    const text = await ask("How many candidates and quotes sent?")
    expect(text).toContain("**Candidates:** 5 in total")
    expect(text).toMatch(/Quotes sent:\*\* the Business Development module is switched off/)
    expect(await ask("How many enquiries today?")).not.toMatch(/BD|Business/)
  })

  it("leaves names, places, stages, lists and how-to questions to their own answers", () => {
    for (const q of [
      "How do I add a candidate?", "how to create a quotation", "What is conversion rate?", "what is weekly MIS?", "Find candidate Asha",
      "Show me John Mathew", "How many candidates from Kochi", "How many candidates in Interview stage?", "Show BD invoice INV-1",
      "How much does Acme owe us?", "How many candidates joined this month?", "List employers from Google", "show candidates",
      "Which invoices are unpaid?", "total BD outstanding?", "quotation sent to Acme", "Why are candidates low today?", "import candidates",
      "How many quotes sent to Infosys this week?", "Where can I see income?", "add vacancy", "steps to record payment", "delete candidate", "what is the monthly report?", "explain dashboard", "How is income calculated?",
    ])
      expect(figureQuestion(q, undefined, T), q).toBeNull()
  })
})
