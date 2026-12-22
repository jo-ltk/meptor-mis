/**
 * R8-01 (22 Dec 2026): "How much income collected total including recruitment and BD, dates labelled?" was answered "no BD, total 0" while the
 * Income page showed Recruitment ₹1.01 + BD ₹501 = ₹502.01. Every question goes through POST /api/assistant; the expected figures come from
 * the reporting engine and `bdReport`, the functions of the dashboard, Weekly, Monthly and Income pages.
 */
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({
  user: { id: "r8-admin", name: "Admin", email: "r8-admin@example.com", role: "admin", orgRole: "admin", activeOrganisationId: null as string | null },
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
    yield "There is no BD income. Total: 0."
  },
}))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (fn: unknown) => fn }))

import { POST } from "@/app/api/assistant/route"
import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { figureQuestion } from "@/lib/assistant/figure-question"
import { answerFigures } from "@/lib/assistant/figures"
import { finalPlan, heuristicPlan } from "@/lib/assistant/planner"
import { bdReport, createCompany } from "@/lib/business-development/service"
import { addDays, addMonths, fiscalYearStart, formatDate, monthRange, quarterRange, today, type Range } from "@/lib/dates"
import { formatMoney } from "@/lib/format"
import { presetRange, type Preset } from "@/lib/period"
import type { MisEngine } from "@/lib/reporting/engine"
import { loadEngine } from "@/lib/reporting/load"
import { ensureTestUserWithOrg, TEST_ORG_ID } from "./helpers/tenant-fixture"

let client: PGlite
let db: Db
let m: MisEngine
const T = today()
const ALL: Range = { from: "2000-01-01", to: T }
const DATES = [T, addDays(T, -1), addDays(T, -7), addMonths(T, -1), addDays(T, -400)]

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
  // Recruitment ₹1.01 in all, one paisa of it today; BD ₹501.00 in all, less a payment that was reversed.
  const recruitment = [["candidate", 0.01], ["employer", 0.2], ["hr_service", 0.3], ["candidate", 0.1], ["employer", 0.4]] as const
  for (const [i, [incomeType, amount]] of recruitment.entries()) {
    const [entry] = await db
      .insert(s.incomeEntries)
      .values({ organisationId: TEST_ORG_ID, incomeDate: DATES[i], incomeType, amount, currency: "INR", status: "paid", externalId: `R8-${i}` })
      .returning()
    await db.insert(s.incomePayments).values({ organisationId: TEST_ORG_ID, incomeEntryId: entry.id, paymentDate: DATES[i], amount, currency: "INR", dedupeKey: `r8-${i}` })
  }
  const { company } = await createCompany({ name: "R8 Works" })
  const pay = (paymentDate: string, amountMinor: number, more: object = {}) =>
    db
      .insert(s.bdPayments)
      .values({ organisationId: TEST_ORG_ID, companyId: company.id, paymentDate, amountMinor, currency: "INR", idempotencyKey: crypto.randomUUID(), recordedBy: h.user.id, ...more })
      .returning()
  for (const [i, minor] of [10000, 5000, 20000, 10100, 5000].entries()) await pay(DATES[i], minor)
  const [wrong] = await pay(T, 7500)
  await pay(T, 7500, { reversesPaymentId: wrong.id })
  await pay(T, 99900, { archivedAt: new Date() })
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
  const events = (await res.text()).trim().split("\n").map((l) => JSON.parse(l) as { t: string; text?: string })
  expect(events.filter((e) => e.t === "error" || e.t === "notice"), turns.at(-1)).toEqual([])
  return events.filter((e) => e.t === "delta").map((e) => e.text).join("")
}
const inr = (n: number) => formatMoney(n, "INR")
/** The pages' own figures for a range. */
async function pages(r: Range) {
  const recruitment = m.collected(r, null, "INR")
  const bd = ((await bdReport(r.from, r.to)).finance.find((x) => x.currency === "INR")?.paymentsReceivedMinor ?? 0) / 100
  return { recruitment: inr(recruitment), bd: inr(bd), both: inr(Math.round((recruitment + bd) * 100) / 100) }
}
const line = (text: string, title: string) => text.split("\n").find((l) => l.includes(`**${title}`)) ?? ""
const preset = (p: Preset) => presetRange(p, T, m.settings.weekStartDay, m.settings.fyStartMonth)
const day = (d: string): Range => ({ from: d, to: d })
/** The settings of a new organisation; checked below against the engine own. */
const FY_START = 4
const fyStart = fiscalYearStart(T, FY_START)

/** Both ledgers and the sum for a range, each with its own dates, and no model asked. */
async function expectAll(question: string, r: Range, label: string | RegExp) {
  const text = await ask(question)
  const want = await pages(r)
  for (const [title, amount] of [["Recruitment income collected", want.recruitment], ["BD payments", want.bd], ["Combined income (recruitment + BD)", want.both]] as const) {
    const found = line(text, title)
    const part = found.replace(/^.*?:\*\* /, "").split("; ").find((x) => (label instanceof RegExp ? label.test(x) : x.includes(label)))
    expect(part, `${question} → ${title} for ${label}\n${text}`).toBeDefined()
    expect(part!.startsWith(`${amount} `), `${question} → ${title}: wanted ${amount}\n${text}`).toBe(true)
  }
  expect(h.calls, question).toBe(0)
  return text
}
const TOTAL = `in total, any payment date up to ${formatDate(T)}`

describe("R8-01 income answers: recruitment, BD and combined", () => {
  it("the fixture is the reported state", async () => {
    expect(m.settings.fyStartMonth).toBe(FY_START)
    expect(await pages(ALL)).toEqual({ recruitment: "₹1.01", bd: "₹501", both: "₹502.01" })
  })

  it.each([
    "How much income collected total including recruitment and BD, dates labelled?",
    "how much income collected total including recruitment and bd dates labeled",
    "Total income collected including BD and recruitment, with dates",
    "What is the total income?",
    "total income",
    "how much total income have we collected so far?",
    "How much money did we receive in total from recruitment and business development?",
    "Combined income of both ledgers in total",
    "What is our combined income, recruitment plus BD, in total?",
    "total revenue across recruitment & BD",
    "total collections (recruitment + BD) with payment dates",
    "Overall income including BD payments",
    "Give me the grand total of income from recruitment, HR and BD",
    "how much total icome colected with BD",
    "Total income, show recruitment and BD separately and the combined amount",
    "total income by ledger with BD included",
    "all time income for recruitment and BD please, mention the dates clearly",
    "How much payment have we received in total?",
    "Total earnings to date incl. BD",
    "total income collected inclusive of BD, kindly itemise with dates",
  ])("total: %s", async (q) => void (await expectAll(q, ALL, TOTAL)))

  it.each([
    ["income today", day(T), "today"],
    ["How much income did we collect today including BD?", day(T), "today"],
    ["today's income, recruitment and BD combined", day(T), "today"],
    ["how much money came in today", day(T), "today"],
    ["income yesterday with BD", day(addDays(T, -1)), "yesterday"],
    ["income collected this week", "this_week", "this week"],
    ["weekly income including recruitment and BD, dates labelled", "this_week", "this week"],
    ["last week's total income including BD", "last_week", "last week"],
    ["income this month both recruitment and BD", "this_month", "this month"],
    ["monthly revenue", "this_month", "this month"],
    ["previous month collections incl BD", "last_month", "last month"],
    ["income this quarter", "this_quarter", "this quarter"],
    ["income this financial year including BD", "fytd", "financial year to date"],
    ["income last financial year with BD", { from: addMonths(fyStart, -12), to: addDays(fyStart, -1) }, "last financial year"],
    ["last FY income", { from: addMonths(fyStart, -12), to: addDays(fyStart, -1) }, "last financial year"],
    ["income last quarter", quarterRange(addDays(quarterRange(T, FY_START).from, -1), FY_START), "last quarter"],
    ["income in the last 30 days including BD", { from: addDays(T, -29), to: T }, "last 30 days"],
    ["income in the last 2 weeks", { from: addDays(T, -13), to: T }, "last 14 days"],
    ["income in the past 3 months with bd", { from: addDays(addMonths(T, -3), 1), to: T }, "last 3 months"],
    ["income last 12 months", "last_12_months", "last 12 months"],
    [`income since ${formatDate(addDays(T, -7))} including BD`, { from: addDays(T, -7), to: T }, /\d/],
    [`income on ${addDays(T, -7).split("-").reverse().join("/")} recruitment and BD`, day(addDays(T, -7)), "on "],
    [`income from ${addDays(T, -8).split("-").reverse().join("/")} to ${T.split("-").reverse().join("/")} including BD`, { from: addDays(T, -8), to: T }, /\d/],
    [`income in ${new Date(`${addMonths(T, -1)}T00:00:00Z`).toLocaleString("en", { month: "long", timeZone: "UTC" })} with BD`, monthRange(addMonths(T, -1)), /\d/],
    [`income FY ${Number(fyStart.slice(0, 4)) - 1}-${fyStart.slice(2, 4)}`, { from: addMonths(fyStart, -12), to: addDays(fyStart, -1) }, "in financial year"],
  ] as [string, Range | Preset, string | RegExp][])("period: %s", async (q, r, label) => void (await expectAll(q, typeof r === "string" ? preset(r) : r, label)))

  it("total and today in one question keep their own dates", async () => {
    await expectAll("income total and today, recruitment and BD", ALL, TOTAL)
    await expectAll("income total and today, recruitment and BD", day(T), "today")
    await expectAll("income this week and last week", preset("last_week"), "last week")
    const text = await ask("Total income including BD", "what about today?")
    expect(line(text, "Combined income")).toContain((await pages(day(T))).both)
  })

  it("by type: every type of the Income page, then BD and the sum", async () => {
    for (const q of ["income by type in total", "total income type-wise with BD", "total income from candidates, employers and HR", "candidate, employer and HR income in total"]) {
      const text = await expectAll(q, ALL, TOTAL)
      for (const type of ["candidate", "employer", "hr_service"] as const) expect(line(text, "Recruitment income collected"), text).toContain(` ${inr(m.collected(ALL, type, "INR"))}`)
    }
    const one = await ask("candidate income in total")
    expect(one).toContain(inr(m.collected(ALL, "candidate", "INR")))
    expect(one).not.toContain("BD")
    const target = await ask("total income by source")
    expect(target).toMatch(/Google .*Meta .*Other/)
  })

  it("one ledger when only one is asked for", async () => {
    const all = await pages(ALL)
    for (const q of ["total recruitment income", "total income excluding BD", "total income without BD payments", "recruitment income only in total", "total income except business development"]) {
      const text = await ask(q)
      expect(text, q).toContain(`${all.recruitment} in total`)
      expect(text, q).not.toMatch(/BD payments|Combined/)
    }
    for (const q of ["total BD income", "BD income only in total", "total income from BD", "how much did BD collect in total", "total income excluding recruitment", "total business development revenue"]) {
      const text = await ask(q)
      expect(text, q).toContain(`${all.bd} received in 6 payments`)
      expect(text, q).not.toMatch(/Recruitment income collected|Combined/)
    }
    expect(h.calls).toBe(0)
  })

  it("says that BD is left out, never 0, where the user may not see it", async () => {
    h.modules = ["recruitment", "hr-services"]
    const text = await ask("How much income collected total including recruitment and BD, dates labelled?")
    expect(text).toContain("₹1.01 in total")
    expect(text).toMatch(/BD payments:\*\* .*switched off.*recruitment income only/)
    expect(text).not.toContain("Combined")
    expect(await ask("total income")).not.toMatch(/BD|Business/)
  })

  it("unknown words are named, other questions are not answered as a plain amount", async () => {
    expect(await ask("total income pertaining recruitment and BD")).toContain("not used from your question: “pertaining”")
    for (const q of ["Why did income fall?", "How do I add income?", "income from Acme this month", "average income", "income before yesterday", "income per consultant"]) expect(figureQuestion(q, undefined, T), q).toBeNull()
  })
})

describe("R8-01 the way through the planner", () => {
  const WRONG = [
    null,
    { intent: "bd", bdKind: "company", search: "BD" },
    { intent: "overview", period: "this_month" },
    { intent: "monthly" },
    { intent: "find", search: "income" },
    { intent: "help" },
    { intent: "income", period: "all_time" },
  ]
  it("an income question is planned as income, whatever the model said", () => {
    const q = "How much income from Acme did we collect in total?"
    for (const plan of WRONG) expect(finalPlan(q, (plan ?? heuristicPlan([{ role: "user", content: q }], {})) as never, T)).toMatchObject({ intent: "income", period: "all_time", search: "Acme" })
    expect(finalPlan("BD income from Acme", { intent: "income" }, T)).toMatchObject({ intent: "bd", bdKind: "payment", search: "Acme" })
    expect(finalPlan("BD invoice INV-1 income", { intent: "bd", bdKind: "invoice", search: "INV-1" }, T)).toMatchObject({ bdKind: "invoice" })
  })

  it("gives both ledgers and the sum, says the name was not used, and asks no model", async () => {
    for (const plan of WRONG) {
      h.plan = plan
      const text = await ask("How much income from Acme did we collect in total?")
      for (const x of ["₹1.01", "₹501", "₹502.01", formatDate(T), "“Acme”"]) expect(text).toContain(x)
      expect(text).not.toMatch(/no BD/i)
    }
    expect(h.calls).toBe(0)
  })

  it("a named BD payer gets the payments of that company, less the reversed one", async () => {
    expect(await ask("BD income from R8 Works")).toMatch(/₹501 received in all/)
  })

  it("weekly, monthly and overview answers carry BD and the combined total as well", async () => {
    const { retrieve } = await import("@/lib/assistant/retrieve")
    const viewer = { id: h.user.id, role: "admin" as const, bdAllowed: true }
    for (const [plan, r] of [[{ intent: "weekly" }, preset("this_week")], [{ intent: "monthly" }, monthRange(T)], [{ intent: "overview", period: "this_month" }, preset("this_month")]] as const) {
      const got = await retrieve(db, m, plan, viewer)
      const want = await pages(r)
      expect(got.summary, plan.intent).toContain(want.both)
      expect(JSON.stringify(got.facts)).toContain(`"combined":"${want.both}"`)
      const without = await retrieve(db, m, plan, { ...viewer, bdAllowed: false })
      expect(without.facts, plan.intent).toMatchObject({ incomeInAll: { note: expect.stringContaining("not included") } })
      expect(JSON.stringify(without.facts)).not.toContain('"combined"')
    }
  })
})

describe("R8-01 the other question types", () => {
  it.each([
    ["how many BD leads this month", /^\*\*BD enquiries:/],
    ["total candidates and employers with dates labelled", /\*\*Candidates:\*\* 0 in total[\s\S]*\*\*Employers:\*\* 0 in total/],
    ["How many candidates do we have, including archived?", /archived records are not counted/],
    ["BD summary this month", /\*\*BD payments:\*\* .*this month/],
    ["value of accepted quotations this month", /\*\*Value of accepted quotations:\*\* ₹0 in 0 accepted this month/],
    ["how many invoices were paid", /\*\*Paid BD invoices:\*\* 0 fully paid now/],
    ["payments reversed this month", /\*\*BD payments reversed:\*\* 1 worth ₹75 this month/],
    ["how many work orders are in progress", /0 in progress now/],
    ["follow-ups due tomorrow", /due tomorrow \(/],
    ["how much did we invoice in total including BD", /Recruitment income invoiced:\*\*[\s\S]*\*\*BD invoices:/],
    ["total outstanding including BD", /Recruitment income outstanding:\*\*[\s\S]*\*\*BD invoices outstanding:/],
    ["total outstanding excluding BD", /^\*\*Recruitment income outstanding:\*\*[^\n]*$/],
    ["outstanding in BD including dates", /^\*\*BD invoices outstanding:\*\* ₹0 as of/],
    ["BD target this month", /no targets are kept for Business Development/],
    ["expected income this month", /\*\*Recruitment income expected:\*\* ₹0 this month/],
  ] as const)("%s", async (q, wanted) => {
    expect(await ask(q)).toMatch(wanted)
    expect(h.calls).toBe(0)
  })

  it("a greeting waits for no model", async () => {
    expect(await ask("Good morning")).toMatch(/^Good morning!/)
    expect(h.calls).toBe(0)
  })
})

describe("R9-02 a question about several figures is answered for all of them", () => {
  const SECTIONS = ["Candidates", "Employers", "Quotations", "Recruitment income collected", "BD payments", "Combined income"]
  for (const q of [
    "Summarise candidates, employers, quotes and income for the client presentation",
    "For the demo: number of candidates, number of active employers, quotations by status, and the income this month",
    "Kindly prepare candidates, employers, quotes and income so I can present them nicely to the client tomorrow morning at the meeting",
  ])
    it(q, async () => {
      const text = await ask(q)
      for (const title of SECTIONS) expect(line(text, title), title).not.toBe("")
      expect(h.calls).toBe(0) // no AI model: busy models cannot take a section away
    })

  it("the words that were not understood are named", async () => {
    expect(line(await ask("candidates, employers, quotes, income and attendance"), "Not used")).toContain("“attendance”")
  })

  it("questions that only mention several things still go the usual way", () => {
    for (const q of [
      "Which employers have the most vacancies?", "Find candidates who applied for jobs in Kochi", "Why did candidates and employers fall?",
      "How do I add a candidate and an employer?", "How to import candidates, employers and income?", "Explain candidates, quotes and income",
    ])
      expect(figureQuestion(q, undefined, T), q).toBeNull()
  })

  it("one section that cannot be read does not take the others with it", async () => {
    const asked = figureQuestion("candidates, vacancies and employers count", undefined, T)!
    const access = { organisationId: TEST_ORG_ID, leadTypes: ["candidate", "employer", "hr_service"] as const, recruitment: true, bdBlocked: null, employee: false }
    const down = async (): Promise<never> => { throw new Error("connection lost") }
    const { summary } = await answerFigures(asked, m, access, down)
    expect(line(summary, "Candidates")).toMatch(/in total/)
    expect(line(summary, "Employers")).toMatch(/in total/)
    expect(line(summary, "Vacancies")).toContain("could not be read just now")
    // Nothing at all could be read: the route's own error with its retry, not an empty answer.
    await expect(answerFigures(figureQuestion("how many vacancies in total", undefined, T)!, m, access, down)).rejects.toThrow("connection lost")
  })
})
