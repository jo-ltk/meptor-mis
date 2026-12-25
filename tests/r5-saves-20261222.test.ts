/** Fix round 5 of 2026-12-22, database side. Every fixture goes through the same actions and services the app uses. */
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { eq } from "drizzle-orm"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const { auth, fault } = vi.hoisted(() => ({
  auth: {
    user: { id: "r5-admin", name: "Admin", email: "r5-admin@example.com", role: "admin", activeOrganisationId: null as string | null },
  },
  fault: { before: [] as unknown[], hang: false },
}))
vi.mock("@/lib/session", async () => {
  const { can } = await import("@/lib/permissions")
  class PermissionError extends Error {}
  class SessionEndedError extends PermissionError {}
  return {
    PermissionError,
    SessionEndedError,
    getCurrentUser: async () => auth.user,
    getRequestUser: () => undefined,
    withRequestUser: async (_u: unknown, fn: () => Promise<unknown>) => fn(),
    requirePermission: async (permission: Parameters<typeof can>[1]) => {
      if (!can(auth.user.role, permission)) throw new PermissionError("You do not have permission to do this.")
      return auth.user
    },
    requireLeadTypeModule: async () => {},
    requireAreaPage: async () => auth.user,
  }
})
// The real transaction, with a failure or a hang injected before it runs.
vi.mock("@/lib/organisation-context", async (original) => {
  const real = await original<typeof import("@/lib/organisation-context")>()
  return {
    ...real,
    withActiveOrganisationContext: async (...args: Parameters<typeof real.withActiveOrganisationContext>) => {
      const before = fault.before.shift()
      if (before) throw before
      if (fault.hang) return new Promise<never>(() => {})
      return real.withActiveOrganisationContext(...args)
    },
  }
})
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (fn: unknown) => fn }))
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`)
  },
  useRouter: () => ({ refresh: () => {}, push: () => {} }),
  usePathname: () => "/dashboard/follow-ups",
}))
vi.mock("server-only", () => ({}))
const modules = vi.hoisted(() => ({ bd: true }))
vi.mock("@/lib/modules/access", async (original) => ({
  ...(await original<typeof import("@/lib/modules/access")>()),
  isModuleEnabledFor: async () => modules.bd,
}))
// The page's own loader, minus sign-in: the engine still reads the leads from the database.
vi.mock("@/lib/page-context", () => ({
  reportContext: async () => {
    const { getDb } = await import("@/db")
    const { loadEngine: load } = await import("@/lib/reporting/load")
    const { today: now } = await import("@/lib/dates")
    return { user: auth.user, today: now(), imports: [], engine: await load(getDb(), { today: now(), money: false }) }
  },
}))
vi.mock("@/components/data-freshness", () => ({ DataFreshness: () => null }))

import { renderToStaticMarkup } from "react-dom/server"
import FollowUpsPage from "@/app/(app)/dashboard/follow-ups/page"
import { createCandidateAction, createRecruitmentLeadAction } from "@/app/(app)/dashboard/candidate-actions"
import { completeBdFollowUpAction, completeLeadFollowUpAction } from "@/app/(app)/dashboard/follow-ups/actions"
import { getLeadDetail, updateRecruitmentLead } from "@/app/(app)/dashboard/leads-actions"
import { loadEngine } from "@/lib/reporting/load"
import { weekly } from "@/lib/reporting/reports"
import { candidateChoices, saveVacancy, setVacancyStatus, vacanciesPageData } from "@/lib/recruitment/service"
import { withUserContext } from "@/db/rls"
import { createSubmissionSender } from "@/components/form/submission-sender"
import { mergeVacancies, openFigures, unconfirmedChanges, withVacancyStatus } from "@/app/(app)/dashboard/vacancies/vacancy-live-state"
import { transactionLimits } from "@/db/rls"
import { withTransientDbRetry } from "@/lib/db-retry"
import { withSaveDeadline } from "@/lib/save-deadline"
import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import {
  addFollowUp,
  bdReport,
  createCompany,
  createEnquiry,
  createQuotation,
  decideQuotation,
} from "@/lib/business-development/service"
import { addDays, today, weekRange } from "@/lib/dates"
import { readFileSync } from "node:fs"
import { deleteIncomeRecord, saveIncomeRecord } from "@/app/(app)/dashboard/income/actions"
import { finalPlan, heuristicPlan, isDeterministicCountQuestion } from "@/lib/assistant/planner"
import { quotationActivity } from "@/lib/assistant/quotation-activity"
import { retrieve, stageLabels } from "@/lib/assistant/retrieve"
import type { Plan } from "@/lib/assistant/schema"
import { applyIncomeChanges, paidParts, paidPartsAfterSave, pendingIncomeChanges, type LiveIncome } from "@/lib/income-live"
import { presetRange } from "@/lib/period"
import { dashboardSummary, incomeSummary } from "@/lib/reporting/reports"
import { stageEventText } from "@/lib/stage-history"
import { ensureTestUserWithOrg, TEST_ORG_ID } from "./helpers/tenant-fixture"

let client: PGlite
let db: Db

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await ensureTestUserWithOrg(db, { id: auth.user.id, name: "Admin", email: auth.user.email, role: "admin" })
})
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})

beforeEach(() => {
  fault.before = []
  fault.hang = false
})

let n = 0
async function entryForm(type: "candidate" | "employer" | "hr_service", name: string, patch: Record<string, string> = {}, rank = 1) {
  const label = `r5_${type}_${++n}`
  const [stage] = await db
    .insert(s.stageDefinitions)
    .values({ organisationId: TEST_ORG_ID, leadType: type, key: label, label, rank, category: "open" })
    .returning()
  const [source] = await db.insert(s.leadSources).values({ organisationId: TEST_ORG_ID, name: label }).returning()
  const f = new FormData()
  const values = { leadType: type, name, enquiryDate: today(), sourceId: String(source.id), stageId: String(stage.id), ...patch }
  for (const [k, v] of Object.entries(values)) f.set(k, v)
  return f
}
const copy = (f: FormData) => {
  const c = new FormData()
  for (const [k, v] of f.entries()) c.set(k, v)
  return c
}
const named = (name: string) => db.select().from(s.leads).where(eq(s.leads.name, name))

describe("R5-01 candidate double save", () => {
  it("a double click sends one request, saves one candidate and gives both clicks the same answer, within 10 s", async () => {
    const send = createSubmissionSender<Awaited<ReturnType<typeof createCandidateAction>>>()
    const action = vi.fn(createCandidateAction)
    const form = await entryForm("candidate", "Double Click", { phone: "+91 98765 00001" })
    const started = Date.now()
    const [first, second] = await Promise.all([send(action, form), send(action, copy(form))])
    expect(Date.now() - started).toBeLessThan(10_000)
    expect(action).toHaveBeenCalledTimes(1)
    expect(first?.redirectTo).toContain("/dashboard/candidates")
    expect(second).toEqual(first)
    expect(await named("Double Click")).toHaveLength(1)
    // The next record entered on the same mounted form is a new one.
    await send(action, await entryForm("candidate", "Next Person"))
    expect(await named("Next Person")).toHaveLength(1)
  })

  it("two requests that both reach the server with the same key still save one candidate", async () => {
    const form = await entryForm("candidate", "Two Requests", { submissionKey: crypto.randomUUID(), submissionAttempt: "1" })
    const results = await Promise.all([createCandidateAction(form), createCandidateAction(copy(form))])
    expect(results[0]?.redirectTo).toBeTruthy()
    expect(results[1]).toEqual(results[0])
    expect(await named("Two Requests")).toHaveLength(1)
  })

  it("a short outage is still retried by itself", async () => {
    fault.before = [Object.assign(new Error("db"), { cause: Object.assign(new Error("pg"), { code: "XX000" }) })]
    const form = await entryForm("candidate", "Short Outage", { submissionKey: crypto.randomUUID(), submissionAttempt: "1" })
    expect((await createCandidateAction(form))?.redirectTo).toBeTruthy()
    expect(await named("Short Outage")).toHaveLength(1)
  })

  it("a database that never answers ends in a retryable error before 10 s, and the retry saves one record", async () => {
    const form = await entryForm("candidate", "Hung Database", { submissionKey: crypto.randomUUID(), submissionAttempt: "1" })
    fault.hang = true
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] })
    let answer: Awaited<ReturnType<typeof createCandidateAction>>
    const pending = createCandidateAction(form).then((r) => (answer = r))
    await vi.advanceTimersByTimeAsync(9_100)
    vi.useRealTimers()
    await pending
    expect(answer!).toMatchObject({ error: expect.stringContaining("Press Save again") })
    fault.hang = false
    expect((await createCandidateAction(form))?.redirectTo).toBeTruthy()
    expect(await named("Hung Database")).toHaveLength(1)
  })

  it("retries inside a save stop at its deadline instead of multiplying", async () => {
    const busy = Object.assign(new Error("pg"), { code: "XX000" })
    const run = vi.fn(async () => {
      throw busy
    })
    await expect(withSaveDeadline(() => withTransientDbRetry(() => withTransientDbRetry(run)), { ms: 600 })).rejects.toThrow()
    expect(run.mock.calls.length).toBeLessThanOrEqual(2)
  })

  it("inside a deadline PostgreSQL is told to stop by then; elsewhere the usual limits hold", () => {
    expect(transactionLimits(3_000)).toEqual({ statement: "3000ms", lock: "3000ms" })
    expect(transactionLimits(null)).toEqual({ statement: "25000ms", lock: "10000ms" })
  })
})

async function followUpsPage(params: Record<string, string> = {}) {
  // The page is <Suspense><Content/></Suspense>: run the async part, then render what it returns.
  const content = (FollowUpsPage({ searchParams: Promise.resolve(params) }) as React.ReactElement<{ children: React.ReactElement }>).props
    .children
  return renderToStaticMarkup(await (content.type as (p: unknown) => Promise<React.ReactElement>)(content.props))
}
const idOf = (r: { redirectTo?: string } | undefined) => r!.redirectTo!.split("lead=")[1]
const fd = (values: Record<string, string>) => {
  const f = new FormData()
  for (const [k, v] of Object.entries(values)) f.set(k, v)
  return f
}
const tomorrow = addDays(today(), 1)
const range = { from: addDays(today(), -3), to: addDays(today(), 5) }

describe("R5-06 recruitment follow-ups can be set, completed and counted", () => {
  const dueInWeekly = async () => {
    const report = weekly(await loadEngine(db, { today: today(), money: false }), range)
    const row = report.sections.find((x) => x.id === "followups")!.rows.find((r) => r.label === "Follow-ups due in period")!
    return (row as { total: number }).total
  }

  it.each(["candidate", "employer", "hr_service"] as const)("%s: add with tomorrow's date, listed, completed from the list", async (type) => {
    const before = await dueInWeekly()
    const name = `Follow ${type}`
    const create = type === "candidate" ? createCandidateAction : createRecruitmentLeadAction
    const id = idOf(await create(await entryForm(type, name, { followUpDate: tomorrow })))
    expect(await dueInWeekly()).toBe(before + 1)
    const html = await followUpsPage()
    expect(html).toContain(name)
    expect(html).toContain(`Complete follow-up for ${name}`)

    expect(await completeLeadFollowUpAction(fd({ id, date: tomorrow, nextDate: "" }))).toEqual({})
    expect(await followUpsPage()).not.toContain(name)
    expect(await dueInWeekly()).toBe(before)
    // A second click, or a list opened before, cannot complete it again.
    expect((await completeLeadFollowUpAction(fd({ id, date: tomorrow, nextDate: "" }))).error).toMatch(/already completed/)
    const audits = await db.select().from(s.auditLogs).where(eq(s.auditLogs.entityId, id))
    expect(audits.filter((a) => a.action === "lead.follow_up.complete")).toHaveLength(1)
  })

  it("the edit form sets, moves and clears the date, and a form without the field leaves it alone", async () => {
    const id = idOf(await createCandidateAction(await entryForm("candidate", "Edit Follow Up")))
    const save = async (patch: Record<string, string>) => {
      const d = await getLeadDetail(id)
      if (!d.ok) throw new Error(d.error)
      const l = d.data.lead
      const r = await updateRecruitmentLead(
        fd({ id, leadType: "candidate", name: l.name, enquiryDate: l.enquiryDate, sourceId: String(l.sourceId), stageId: String(l.stageId), version: l.version, ...patch }),
      )
      expect(r).toEqual({ ok: true, data: true })
      const after = await getLeadDetail(id)
      return after.ok ? after.data.lead.nextFollowUp : undefined
    }
    expect(await save({ followUpDate: tomorrow })).toBe(tomorrow)
    expect(await save({ notes: "x" })).toBe(tomorrow)
    expect(await save({ followUpDate: "" })).toBeNull()
  })

  it("a form opened before the field existed still saves", async () => {
    const f = await entryForm("candidate", "Old Open Tab")
    expect(f.has("followUpDate")).toBe(false)
    idOf(await createCandidateAction(f))
  })

  it("completing with a next date moves the follow-up; a past date and a viewer are refused", async () => {
    const id = idOf(await createCandidateAction(await entryForm("candidate", "Next Date", { followUpDate: tomorrow })))
    expect((await completeLeadFollowUpAction(fd({ id, date: tomorrow, nextDate: addDays(today(), -1) }))).error).toMatch(/past/)
    auth.user.role = "viewer"
    expect((await completeLeadFollowUpAction(fd({ id, date: tomorrow, nextDate: "" }))).error).toMatch(/permission/)
    auth.user.role = "admin"
    expect(await completeLeadFollowUpAction(fd({ id, date: tomorrow, nextDate: addDays(today(), 3) }))).toEqual({})
    expect((await named("Next Date"))[0].nextFollowUpDate).toBe(addDays(today(), 3))
  })

  it("Business Development: tomorrow's task is due (not overdue) in this week's report, and completes from the list", async () => {
    const start = (await bdReport(range.from, range.to)).followUps
    const { company } = await createCompany({ name: "BD Follow Co" })
    const enquiry = await createEnquiry({ companyId: company.id, enquiryDate: today(), description: "Hiring" })
    await addFollowUp({ enquiryId: enquiry.id, actualDate: today(), scheduledDate: tomorrow, outcome: "Connected" })
    expect((await bdReport(range.from, range.to)).followUps).toMatchObject({ due: start.due + 1, overdue: start.overdue })
    const [task] = await db.select().from(s.bdFollowUpTasks).where(eq(s.bdFollowUpTasks.enquiryId, enquiry.id))
    expect(await followUpsPage()).toContain("Complete follow-up for BD Follow Co")
    expect(await completeBdFollowUpAction(fd({ enquiryId: enquiry.id, taskId: task.id, outcome: "Connected" }))).toEqual({})
    expect(await followUpsPage()).not.toContain("BD Follow Co")
    expect((await bdReport(range.from, range.to)).followUps).toMatchObject({ due: start.due, overdue: start.overdue, completed: start.completed + 2 })
  })
})

describe("R5-09 / R5-10 vacancies", () => {
  const actor = { id: auth.user.id, email: auth.user.email }
  const inOrg = <T,>(fn: (tx: Db) => Promise<T>) => withUserContext(auth.user.id, TEST_ORG_ID, (tx) => fn(tx as unknown as Db))
  const summary = (v: Awaited<ReturnType<typeof vacanciesPageData>>["vacancies"][number]) => ({
    ...v,
    location: v.location ?? "",
    requirements: v.requirements ?? "",
    closedDate: v.closedDate ?? "",
  })

  it("a saved vacancy is listed and counted before the refresh, and the refreshed page confirms it", async () => {
    const employerLeadId = idOf(await createRecruitmentLeadAction(await entryForm("employer", "Vacancy Employer")))
    const before = (await inOrg((tx) => vacanciesPageData(tx, TEST_ORG_ID))).vacancies.map(summary)
    const input = {
      employerLeadId, title: "Staff Nurse", positions: 3, location: "Test City", status: "open", requirements: "", openedDate: today(), closedDate: "",
    }
    const { id } = await inOrg((tx) => saveVacancy(tx, TEST_ORG_ID, actor as never, input))
    const change = { ...input, id, employerName: "Vacancy Employer" }
    // The old page plus the change: what the screen shows at once.
    const shown = openFigures(mergeVacancies(before, [change]))
    expect(shown.open).toBe(openFigures(before).open + 1)
    expect(unconfirmedChanges(before, [change])).toHaveLength(1)
    const fresh = (await inOrg((tx) => vacanciesPageData(tx, TEST_ORG_ID))).vacancies.map(summary)
    expect(openFigures(fresh)).toEqual(shown)
    expect(unconfirmedChanges(fresh, [change])).toEqual([])

    // Close: badge and count at once, then confirmed.
    const closed = { ...change, status: "closed", closedDate: today() }
    expect(openFigures(mergeVacancies(fresh, [closed])).open).toBe(openFigures(before).open)
    await inOrg((tx) => setVacancyStatus(tx, TEST_ORG_ID, actor as never, { id, status: "closed" }))
    const after = (await inOrg((tx) => vacanciesPageData(tx, TEST_ORG_ID))).vacancies.map(summary)
    expect(unconfirmedChanges(after, [closed])).toEqual([])
    expect(withVacancyStatus({ vacancies: fresh }, id, "closed", today()).vacancies.find((v) => v.id === id)).toMatchObject({ status: "closed" })
  })

  it("a candidate in another city is not labelled as the same location; one in the same city is", async () => {
    const employerLeadId = idOf(await createRecruitmentLeadAction(await entryForm("employer", "Place Employer")))
    await createCandidateAction(await entryForm("candidate", "Far Nurse", { jobRole: "Theatre Nurse", location: "Alappuzha City, Kerala" }))
    await createCandidateAction(await entryForm("candidate", "Near Nurse", { jobRole: "Theatre Nurse", location: "test city" }))
    const { id } = await inOrg((tx) =>
      saveVacancy(tx, TEST_ORG_ID, actor as never, {
        employerLeadId, title: "Theatre Nurse", positions: 1, location: "Test City, Kerala", status: "open", requirements: "", openedDate: today(), closedDate: "",
      }),
    )
    const { candidates } = await inOrg((tx) => candidateChoices(tx, TEST_ORG_ID, { employerLeadId, vacancyId: id, search: "" }))
    const reasons = (name: string) => candidates.find((x) => x.name === name)!.reasons.join(" ")
    expect(reasons("Far Nurse")).not.toContain("Same location")
    expect(reasons("Near Nurse")).toContain("Same location")
  })
})

describe("R5-02 the assistant gives the dashboard's and the Weekly MIS's numbers", () => {
  /** The route's own steps after the model has (or has not) returned a plan. */
  async function ask(question: string, model?: Plan) {
    const engine = await loadEngine(db, { today: today() })
    const plan = finalPlan(question, model ?? heuristicPlan([{ role: "user", content: question }], stageLabels(engine)), engine.today)
    const result = plan.bdActivity
      ? await quotationActivity(engine, plan, false)
      : await retrieve(db, engine, plan, { id: auth.user.id, role: "admin", bdAllowed: true })
    return { answer: result.summary, plan, engine, verbatim: isDeterministicCountQuestion(question, plan) }
  }
  const MODELS: (Plan | undefined)[] = [
    undefined,
    { intent: "overview" },
    { intent: "find", search: "employers" },
    { intent: "bd", bdKind: "company" },
    { intent: "bd", bdKind: "quotation", search: "sent", period: "this_week" },
  ]

  it("total employers, however it is put", async () => {
    for (const name of ["Golden Employer A", "Golden Employer B"]) idOf(await createRecruitmentLeadAction(await entryForm("employer", name)))
    for (const q of ["Total employers", "How many employers are there on the dashboard?", "total number of employers registered", "What is the total employer count"])
      for (const model of MODELS) {
        const r = await ask(q, model)
        const kpi = dashboardSummary(r.engine, presetRange("fytd", r.engine.today, 1, 4)).kpis.employerEnquiries.value
        const all = r.engine.leadsOf({ type: "employer" }).length
        expect(kpi).toBeGreaterThanOrEqual(2)
        expect(r.answer, `${q} ${JSON.stringify(model)}`).toContain(`${all} employer enquiries in total`)
        expect(r.answer).toContain(`${kpi} in the financial year to date, as on the dashboard`)
        expect(r.verbatim).toBe(true)
      }
  })

  it("quotes sent and accepted in a week equal the Weekly report, with the scope named", async () => {
    const { company } = await createCompany({ name: "Golden Quotes Co" })
    const enquiry = await createEnquiry({ companyId: company.id, enquiryDate: today(), description: "Golden" })
    const ids: string[] = []
    for (let i = 0; i < 3; i++) {
      const q = await createQuotation({ enquiryId: enquiry.id, quoteDate: today(), currency: "INR", items: [{ description: "Fee", quantity: "1", unitPrice: "1000" }] })
      ids.push(q.id)
      await decideQuotation({ quotationId: q.id, status: "Sent" })
    }
    await decideQuotation({ quotationId: ids[0], status: "Accepted" })
    const week = weekRange(today())
    const weeklyFigures = (await bdReport(week.from, week.to)).quotations
    expect(weeklyFigures.sent).toBeGreaterThanOrEqual(3)
    const day = (iso: string) => `${Number(iso.slice(8))} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`
    const dates = `${day(week.from)} – ${day(week.to)}`
    for (const model of MODELS) {
      for (const q of [`Quotes sent ${dates}`, "How many quotations were sent this week?", `how many quotes were sent from ${day(week.from)} to ${day(week.to)}`]) {
        const r = await ask(q, model)
        expect(r.answer, `${q} ${JSON.stringify(model)}`).toMatch(new RegExp(`^${weeklyFigures.sent} quotations sent in `))
        expect(r.answer).toContain("Business Development only")
        expect(r.verbatim).toBe(true)
      }
      expect((await ask("How many quotations were accepted this week?", model)).answer).toMatch(new RegExp(`^${weeklyFigures.accepted} quotations? accepted in `))
    }
  })

  it("a named company, a list or an amount is not turned into a count", async () => {
    const plan = (q: string) => finalPlan(q, heuristicPlan([{ role: "user", content: q }], {}), today())
    for (const q of ["Quotes sent to Golden Quotes Co", "pending quotations", "Show quotation QT-0001", "new quotations this week"]) expect(plan(q).bdActivity, q).toBeUndefined()
  })
})

describe("R5-08 income figures follow the list", () => {
  it("save, paid save and delete give the figures the server then reports", async () => {
    const range = weekRange(today())
    const load = async () => {
      const m = await loadEngine(db, { today: today() })
      const basis = { range, asOf: m.refDate(range) }
      const rows: LiveIncome[] = m.income.map((i) => ({ ...i, ...paidParts(m.paymentsOf(i.id), basis) }))
      const c = incomeSummary(m, range, ["candidate", "employer"]).byCurrency.find((x) => x.currency === "INR")
      return { basis, rows, figures: { proposed: c?.proposed ?? 0, expected: c?.expected ?? 0, outstanding: c?.outstanding ?? 0, collected: c?.collected ?? 0 } }
    }
    const input = { incomeDate: today(), incomeType: "candidate" as const, currency: "INR", invoiceDate: "", relatedExternalId: "", consultantId: "", notes: "" }
    const ids: string[] = []
    for (const [externalId, status, amount] of [["R5-INC-1", "proposed", 0.01], ["R5-INC-2", "proposed", 1.5], ["R5-INC-3", "invoiced", 200], ["R5-INC-4", "paid", 75.25]] as const) {
      const before = await load()
      const r = await saveIncomeRecord({ ...input, externalId, status, amount })
      if (!r.ok) throw new Error(r.error)
      const id = r.data.id!
      ids.push(id)
      const row = { id, currency: "INR", status, amount, incomeDate: today(), invoiceDate: null, ...paidPartsAfterSave({ status, amount, incomeDate: today(), invoiceDate: null }, null, today(), before.basis) }
      const changes = new Map([[id, { row, created: true }]])
      const after = await load()
      expect(applyIncomeChanges(before.figures, "INR", changes, before.rows, before.basis), status).toEqual(after.figures)
      expect(pendingIncomeChanges(changes, after.rows, range).size).toBe(0)
    }
    for (const id of ids) {
      const before = await load()
      expect((await deleteIncomeRecord(id)).ok).toBe(true)
      const changes = new Map([[id, { row: null, created: false }]])
      expect(pendingIncomeChanges(changes, before.rows, range).size).toBe(1)
      const after = await load()
      expect(applyIncomeChanges(before.figures, "INR", changes, before.rows, before.basis)).toEqual(after.figures)
      expect(pendingIncomeChanges(changes, after.rows, range).size).toBe(0)
    }
    expect((await load()).figures).toMatchObject({ proposed: 0, outstanding: 0 })
  })
})

describe("R5-16 / R5-17 records typed in by staff", () => {
  it("a manual employer entered at a later stage says created manually, never first import", async () => {
    const id = idOf(await createRecruitmentLeadAction(await entryForm("employer", "Manual History", {}, 3)))
    const d = await getLeadDetail(id)
    if (!d.ok) throw new Error(d.error)
    const texts = d.data.events.map((e) => stageEventText(e).when).join(" | ")
    expect(texts).toContain("record created manually")
    expect(texts).not.toContain("import")
  })

  it.each(["candidate", "employer"] as const)("editing a %s name twice stores exactly the last name", async (type) => {
    const form = await entryForm(type, "QA-HARK Twice 1")
    const id = idOf(type === "candidate" ? await createCandidateAction(form) : await createRecruitmentLeadAction(form))
    for (const name of ["QA-HARK Twice 1 (Edited)", "QA-HARK Twice 1 (Edited again)"]) {
      const d = await getLeadDetail(id)
      if (!d.ok) throw new Error(d.error)
      const l = d.data.lead
      const edit = { id, leadType: type, name, enquiryDate: l.enquiryDate, sourceId: String(l.sourceId), stageId: String(l.stageId), version: l.version }
      expect(await updateRecruitmentLead(fd(edit))).toEqual({ ok: true, data: true })
      const [row] = await db.select({ name: s.leads.name }).from(s.leads).where(eq(s.leads.id, id))
      expect(row.name).toBe(name)
    }
  })

  it("the one-time repair fixes only names stored twice, and changes nothing the second time", async () => {
    const cases: [string, string][] = [
      ["QA-HARK Candidate 1A-HARK Candidate 1 (Edited)", "QA-HARK Candidate 1 (Edited)"],
      ["QA-HARK Employer 1QA-HARK Employer 1 (Edited)", "QA-HARK Employer 1 (Edited)"],
      ["QA-HARK Candidate 1 (Edited)", "QA-HARK Candidate 1 (Edited)"],
      ["QA-HARK Candidate 1A-HARK Candidate 2", "QA-HARK Candidate 1A-HARK Candidate 2"],
      ["Anna Anna", "Anna Anna"],
      ["Ravi KumarRavi Kumar", "Ravi KumarRavi Kumar"],
    ]
    const ids: string[] = []
    for (const [stored] of cases) ids.push(idOf(await createCandidateAction(await entryForm("candidate", stored))))
    const names = async () => Promise.all(ids.map(async (id) => (await db.select({ name: s.leads.name }).from(s.leads).where(eq(s.leads.id, id)))[0].name))
    const repair = readFileSync("drizzle/0063_qa_hark_name_repair.sql", "utf8")
    await client.exec(repair)
    expect(await names()).toEqual(cases.map(([, fixed]) => fixed))
    await client.exec(repair)
    expect(await names()).toEqual(cases.map(([, fixed]) => fixed))
  })
})
