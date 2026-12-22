/** Fix round 5 of 2026-12-22, database side. Every fixture goes through the same actions and services the app uses. */
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { and, eq } from "drizzle-orm"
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
import { saveVacancy, setVacancyStatus, vacanciesPageData } from "@/lib/recruitment/service"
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
  followUpsOverview,
} from "@/lib/business-development/service"
import { addDays, today } from "@/lib/dates"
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
    await vi.advanceTimersByTimeAsync(8_100)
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
    const vacancy = (await inOrg((tx) => vacanciesPageData(tx, TEST_ORG_ID))).vacancies.find((v) => v.id === id)!
    const reasons = (name: string) => vacancy.suggestions.find((x) => x.name === name)!.reasons.join(" ")
    expect(reasons("Far Nurse")).not.toContain("Same location")
    expect(reasons("Near Nurse")).toContain("Same location")
  })
})
