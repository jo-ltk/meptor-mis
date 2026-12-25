/** Fix round 6 of 2026-12-22: counts, cards, badges and labels follow a save at once, and with the numbers the server then sends. */
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { eq, isNull } from "drizzle-orm"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const { auth, fault } = vi.hoisted(() => ({
  auth: {
    user: { id: "r6-live-admin", name: "Admin", email: "r6-live-admin@example.com", role: "admin", activeOrganisationId: null as string | null },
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
const revalidated = vi.hoisted(() => [] as string[])
vi.mock("next/cache", () => ({ revalidatePath: (p: string) => revalidated.push(p), revalidateTag: vi.fn(), unstable_cache: (fn: unknown) => fn }))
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
import { createElement as h, type ComponentType, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import FollowUpsPage from "@/app/(app)/dashboard/follow-ups/page"
import { createCandidateAction, createRecruitmentLeadAction } from "@/app/(app)/dashboard/candidate-actions"
import { completeBdFollowUpAction, completeLeadFollowUpAction } from "@/app/(app)/dashboard/follow-ups/actions"
import { archiveLead, getLeadDetail, listArchivedLeads, updateRecruitmentLead } from "@/app/(app)/dashboard/leads-actions"
import { recordIncomePayment, saveIncomeRecord } from "@/app/(app)/dashboard/income/actions"
import { withBudgetChanges, type ConsultantBudgetRow } from "@/app/(app)/dashboard/income/income-extras-client"
import { ArchivedShell } from "@/app/(app)/dashboard/admin/archived/archived-shell"
import { TeamCountChips } from "@/app/(app)/dashboard/admin/users/team-counts"
import { FollowUpCount, FollowUpsLive } from "@/app/(app)/dashboard/follow-ups/follow-ups-live"
import { VacancyList } from "@/app/(app)/dashboard/vacancies/vacancy-list"
import { VacancyLive } from "@/app/(app)/dashboard/vacancies/vacancy-live"
import { mergeVacancies, unconfirmedChanges, type VacancySummary } from "@/app/(app)/dashboard/vacancies/vacancy-live-state"
import { BdCursorPager } from "@/components/business-development/shared"
import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import { withUserContext } from "@/db/rls"
import * as s from "@/db/schema"
import { addFollowUp, createCompany, createEnquiry } from "@/lib/business-development/service"
import { archiveBdRecord, listArchivedBdRecords } from "@/lib/business-development/archive"
import { addDays, today, weekRange } from "@/lib/dates"
import { bdFollowUpKey, countsAfter, leadFollowUpKey, pendingCompletions, type CompletedFollowUp, type FollowUpCounts } from "@/lib/follow-up-figures"
import { applyIncomeChanges, incomeAfterPayment, paidParts, pendingIncomeChanges, withPayment } from "@/lib/income-live"
import { applyLeadEdits, factAfterEdit, pendingEdits, type LeadFact, type LeadFigureNumbers } from "@/lib/lead-figures"
import { recordsChanged } from "@/lib/query/records-changed"
import { FIGURE_PATHS, revalidateFigures } from "@/lib/revalidate-figures"
import { saveVacancy, vacanciesPageData } from "@/lib/recruitment/service"
import { loadEngine } from "@/lib/reporting/load"
import { incomeSummary } from "@/lib/reporting/reports"
import { teamCountChange } from "@/lib/team/counts"
import { unconfirmedChanges as unconfirmed } from "@/lib/use-confirmed-changes"
import { QueryClient } from "@tanstack/react-query"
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
  const label = `r6l_${type}_${++n}`
  const [stage] = await db
    .insert(s.stageDefinitions)
    .values({ organisationId: TEST_ORG_ID, leadType: type, key: label, label, rank, category: "open" })
    .returning()
  const [source] = await db.insert(s.leadSources).values({ organisationId: TEST_ORG_ID, name: label }).returning()
  const f = new FormData()
  const values = { leadType: type, name, enquiryDate: today(), sourceId: String(source.id), stageId: String(stage.id), ...patch }
  for (const [k, v] of Object.entries(values)) f.set(k, v)
  return f
}async function followUpsPage(params: Record<string, string> = {}) {
  // The page is <Suspense><Content/></Suspense>: run the async part, then render what it returns.
  const content = (FollowUpsPage({ searchParams: Promise.resolve(params) }) as React.ReactElement<{ children: React.ReactElement }>).props
    .children
  return renderToStaticMarkup(await (content.type as (p: unknown) => Promise<React.ReactElement>)(content.props))
}const idOf = (r: { redirectTo?: string } | undefined) => r!.redirectTo!.split("lead=")[1]
const fd = (values: Record<string, string>) => {
  const f = new FormData()
  for (const [k, v] of Object.entries(values)) f.set(k, v)
  return f
}
const markup = (component: unknown, props: Record<string, unknown>, ...children: ReactNode[]) =>
  renderToStaticMarkup(h(component as ComponentType<Record<string, unknown>>, props, ...children))
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")

describe("R6-04 completing a follow-up", () => {
  const DAYS = 7
  /** The numbers the page itself shows. */
  const shown = async (): Promise<FollowUpCounts> => {
    // A section with nothing in it says so and has no numbers.
    const section = async (show: string) => {
      const t = text(await followUpsPage({ show }))
      const of = (label: string) => Number(new RegExp(`${label} \\((\\d+)\\)`).exec(t)?.[1] ?? 0)
      return { leads: of("Recruitment leads"), bd: of("Business Development") }
    }
    return { overdue: await section("overdue"), today: await section("today"), week: await section("week") }
  }

  it("every count moves to exactly what the refreshed page then shows, for leads and Business Development, with and without a next date", async () => {
    const late = addDays(today(), -2)
    const lead = idOf(await createCandidateAction(await entryForm("candidate", "Live Late", { followUpDate: late })))
    const now = idOf(await createRecruitmentLeadAction(await entryForm("employer", "Live Today", { followUpDate: today() })))
    idOf(await createCandidateAction(await entryForm("candidate", "Live Stays", { followUpDate: today() })))
    const { company } = await createCompany({ name: "Live BD Co" })
    const enquiry = await createEnquiry({ companyId: company.id, enquiryDate: today(), description: "Hiring" })
    await addFollowUp({ enquiryId: enquiry.id, actualDate: today(), scheduledDate: today(), outcome: "Connected" })
    const [task] = await db.select().from(s.bdFollowUpTasks).where(eq(s.bdFollowUpTasks.enquiryId, enquiry.id))

    const steps: { done: CompletedFollowUp; run: () => Promise<{ error?: string }> }[] = [
      {
        done: { key: leadFollowUpKey(lead, late), kind: "leads", date: late, next: addDays(today(), 3) },
        run: () => completeLeadFollowUpAction(fd({ id: lead, date: late, nextDate: addDays(today(), 3) })),
      },
      {
        done: { key: leadFollowUpKey(now, today()), kind: "leads", date: today(), next: null },
        run: () => completeLeadFollowUpAction(fd({ id: now, date: today(), nextDate: "" })),
      },
      {
        done: { key: bdFollowUpKey(task.id), kind: "bd", date: today(), next: null },
        run: () => completeBdFollowUpAction(fd({ enquiryId: enquiry.id, taskId: task.id, outcome: "Connected" })),
      },
    ]
    for (const { done, run } of steps) {
      const before = await shown()
      revalidated.length = 0
      expect(await run()).toEqual({})
      const after = await shown()
      expect(after).not.toEqual(before)
      expect(countsAfter(before, [done], today(), DAYS)).toEqual(after)
      expect(revalidated).toEqual(expect.arrayContaining(["/dashboard/follow-ups", "/dashboard/weekly", "/dashboard/monthly", "/dashboard"]))
    }
  })

  it("the tabs render from the live counts, and a confirmed completion is not subtracted twice", () => {
    const counts = { overdue: { leads: 2, bd: 1 }, today: { leads: 1, bd: 0 }, week: { leads: 4, bd: 0 } }
    const html = markup(FollowUpsLive, { counts, serverKeys: ["a"], today: today(), days: DAYS }, h(FollowUpCount, { key: 1, of: "overdue" }))
    expect(html).toBe("3")
    const done: CompletedFollowUp[] = [{ key: "a", kind: "leads", date: today(), next: null }]
    expect(pendingCompletions(done, ["a", "b"])).toHaveLength(1)
    expect(pendingCompletions(done, ["b"])).toHaveLength(0)
  })
})

describe("R6-09 editing a vacancy", () => {
  it("the list and the search text show the saved values, until the refreshed row holds them", async () => {
    const actor = { id: auth.user.id, email: auth.user.email }
    const inOrg = <T,>(fn: (tx: Db) => Promise<T>) => withUserContext(auth.user.id, TEST_ORG_ID, (tx) => fn(tx as unknown as Db))
    const load = async () =>
      (await inOrg((tx) => vacanciesPageData(tx, TEST_ORG_ID))).vacancies.map(
        (v): VacancySummary => ({ ...v, location: v.location ?? "", requirements: v.requirements ?? "", closedDate: v.closedDate ?? "" }),
      )
    const employerLeadId = idOf(await createRecruitmentLeadAction(await entryForm("employer", "Card Employer")))
    const input = {
      employerLeadId, title: "Old Title", positions: 1, location: "Old City", status: "open", requirements: "Old needs", openedDate: today(), closedDate: "",
    }
    const { id } = await inOrg((tx) => saveVacancy(tx, TEST_ORG_ID, actor as never, input))
    const before = await load()
    const old = before.find((v) => v.id === id)!
    const edit = { title: "New Title", positions: 4, location: "New City", requirements: "New needs", openedDate: addDays(today(), -1) }
    const change = { ...old, ...edit }
    const list = mergeVacancies(before, [change])
    // The server part of the page still holds the old vacancy.
    const card = text(
      markup(
        VacancyLive,
        { vacancies: list },
        h(VacancyList, {
          key: 1,
          rows: [{ ...old, employerArchived: false, candidates: [] }],
          focusRow: null,
          figures: {},
          view: "open",
          search: "",
          employerId: "",
          employers: [],
          addEmployers: [],
          emptyText: null,
          noEmployer: "",
          today: today(),
          canEdit: true,
          canDelete: true,
        }),
      ),
    )
    expect(card).toContain("New Title")
    expect(card).toContain("0 of 4 filled")
    expect(card).toContain("Card Employer · New City")
    expect(card).not.toContain("Old")

    expect(unconfirmedChanges(before, [change])).toHaveLength(1)
    await inOrg((tx) => saveVacancy(tx, TEST_ORG_ID, actor as never, { ...input, ...edit, id }))
    expect(unconfirmedChanges(await load(), [change])).toHaveLength(0)
  })

  it("open records and the bell are asked for again after a save", async () => {
    const client = new QueryClient()
    const keys = [["lead-detail", "1"], ["candidate-recruitment", "1"], ["employer-recruitment", "1"], ["something-else"]]
    for (const k of keys) client.setQueryData(k, {})
    recordsChanged(client)
    // Marked as old, or dropped when it is not on screen: never served as fresh.
    expect(keys.map((k) => client.getQueryState(k)?.isInvalidated ?? true)).toEqual([true, true, true, false])
  })
})

describe("R6-04 / R6-09 editing a lead, income and the team", () => {
  it("the lead figures move to what the reporting engine then counts", async () => {
    const range = weekRange(today())
    const id = idOf(await createCandidateAction(await entryForm("candidate", "Figure Edit")))
    const load = async () => {
      const m = await loadEngine(db, { today: today(), money: false })
      const won = m.wonStage("candidate")
      const has = (list: { id: string }[]) => list.some((l) => l.id === id)
      const leads = m.leadsOf({ type: "candidate" })
      const lead = leads.find((l) => l.id === id)!
      const inPeriod = leads.filter((l) => l.enquiryDate >= range.from && l.enquiryDate <= range.to)
      const wonNow = won ? m.reached(range, won, {}) : []
      const lost = m.entered(range, ["lost"], { type: "candidate", platform: null })
      const open = m.openLeads({ type: "candidate", platform: null })
      const overdue = m.followUpsOverdue(range, { type: "candidate" })
      const numbers: LeadFigureNumbers = {
        total: inPeriod.length,
        google: inPeriod.filter((l) => l.platform === "google").length,
        meta: inPeriod.filter((l) => l.platform === "meta").length,
        won: wonNow.length, lost: lost.length, open: open.length, overdue: overdue.length,
      }
      const fact: LeadFact = { id, listed: true, inPeriod: has(inPeriod), platform: lead.platform, won: has(wonNow), lost: has(lost), open: has(open), overdue: has(overdue) }
      return { numbers, fact, basis: { ...range, today: m.refDate(range), platform: null } }
    }
    const edits = [
      { enquiryDate: today(), followUp: addDays(today(), -3) },
      { enquiryDate: addDays(range.from, -20), followUp: "" },
    ]
    for (const e of edits) {
      const before = await load()
      const d = await getLeadDetail(id)
      if (!d.ok) throw new Error(d.error)
      const l = d.data.lead
      const stage = d.data.stages.find((x) => x.id === l.stageId)!
      const saved = await updateRecruitmentLead(
        fd({ id, leadType: "candidate", name: l.name, enquiryDate: e.enquiryDate, sourceId: String(l.sourceId), stageId: String(l.stageId), version: l.version, followUpDate: e.followUp }),
      )
      expect(saved).toEqual({ ok: true, data: true })
      const after = factAfterEdit(before.fact, { enquiryDate: e.enquiryDate, platform: null, category: stage.category, stageChangedOn: null, followUp: e.followUp || null }, before.basis)
      const now = await load()
      const change = [{ before: before.fact, after }]
      expect(pendingEdits(change, [before.fact])).toHaveLength(1)
      expect(applyLeadEdits(before.numbers, change)).toEqual(now.numbers)
      expect(pendingEdits(change, [now.fact])).toHaveLength(0)
    }
  })

  it("a payment changes Collected, Outstanding and the row to what the server then reports", async () => {
    const range = weekRange(today())
    const load = async () => {
      const m = await loadEngine(db, { today: today() })
      const basis = { range, asOf: m.refDate(range) }
      const rows = m.income.map((i) => ({
        ...i,
        ...paidParts(m.paymentsOf(i.id), basis),
        lastPayment: m.paymentsOf(i.id).map((p) => p.date).sort().at(-1) ?? null,
      }))
      const c = incomeSummary(m, range, ["candidate", "employer"]).byCurrency.find((x) => x.currency === "INR")!
      return { basis, rows, figures: { proposed: c.proposed, expected: c.expected, outstanding: c.outstanding, collected: c.collected } }
    }
    const saved = await saveIncomeRecord({
      externalId: "R6-PAY", status: "invoiced", amount: 100, incomeDate: today(), incomeType: "candidate", currency: "INR", invoiceDate: "", relatedExternalId: "", consultantId: "", notes: "",
    })
    if (!saved.ok) throw new Error(saved.error)
    const id = saved.data.id!
    // The second payment leaves the status "partly_paid": only the money tells it apart. The third pays it in full.
    for (const amount of [30, 20.5, 49.5]) {
      const before = await load()
      const row = before.rows.find((r) => r.id === id)!
      const change = incomeAfterPayment(row, { date: today(), amount }, before.basis)
      const changes = new Map([[id, change]])
      expect(await recordIncomePayment({ submissionKey: crypto.randomUUID(), incomeEntryId: id, paymentDate: today(), amount, reference: "" })).toMatchObject({ ok: true })
      const after = await load()
      expect(applyIncomeChanges(before.figures, "INR", changes, before.rows, before.basis)).toEqual(after.figures)
      expect(withPayment(row, change)).toMatchObject({ ...after.rows.find((r) => r.id === id)! })
      expect(pendingIncomeChanges(changes, before.rows, range).size).toBe(1)
      expect(pendingIncomeChanges(changes, after.rows, range).size).toBe(0)
    }
  })

  it("consultant entries: saved replaces, new joins only its own period, deleted leaves", () => {
    const row = (consultantId: string, periodStart: string, budget: number): ConsultantBudgetRow => ({
      id: `${consultantId}-${periodStart}`, consultantId, consultant: consultantId, periodStart, currency: "INR", budget, feedback: null, suggestions: null,
    })
    const server = [row("a", "2026-12-01", 1), row("b", "2026-12-01", 2)]
    const range = { from: "2026-12-01", to: "2026-12-31" }
    const changes = new Map<string, ConsultantBudgetRow | null>([
      ["a|2026-12-01|INR", row("a", "2026-12-01", 9)],
      ["b|2026-12-01|INR", null],
      ["c|2026-12-01|INR", row("c", "2026-12-01", 3)],
      ["c|2026-11-01|INR", row("c", "2026-11-01", 4)],
    ])
    expect(withBudgetChanges(server, changes, range).map((b) => [b.consultantId, b.budget])).toEqual([["c", 3], ["a", 9]])
    expect([...unconfirmed(changes, (key) => key.startsWith("c|")).keys()]).toEqual(["a|2026-12-01|INR", "b|2026-12-01|INR"])
  })

  it("the team chips move with the table's rows", () => {
    const member = (id: string, status: string) => ({ kind: "member" as const, id, userId: `u${id}`, status })
    const invite = { kind: "invitation" as const, id: "i", status: "pending" }
    const server = [member("1", "active"), member("2", "active"), member("3", "deactivated"), invite]
    expect(teamCountChange(server, server)).toEqual({ members: 0, invited: 0, deactivated: 0 })
    expect(teamCountChange(server, [member("1", "deactivated"), member("3", "deactivated")])).toEqual({ members: -1, invited: -1, deactivated: 1 })
    expect(text(markup(TeamCountChips, { server: { members: 3, invited: 0, deactivated: 1 } }))).toMatch(/Members 3 .*Deactivated 1/)
  })

  it("every save names the pages that count from it", () => {
    revalidated.length = 0
    revalidateFigures("/dashboard/quotations")
    expect(revalidated).toEqual(["/dashboard/quotations", ...FIGURE_PATHS])
    expect(FIGURE_PATHS).toEqual(expect.arrayContaining(["/dashboard/weekly", "/dashboard/monthly", "/dashboard/follow-ups"]))
  })
})

describe("R6-11 notification badge", () => {
  const load = async (storage: Partial<Storage>) => {
    vi.resetModules()
    vi.stubGlobal("window", { localStorage: storage, addEventListener: () => {}, removeEventListener: () => {} })
    return import("@/lib/notifications/read-state")
  }
  const working = () => {
    const kept = new Map<string, string>()
    return { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) }
  }
  afterEach(() => vi.unstubAllGlobals())
  const KEY = "k"

  it("reading clears it at once, for every listener, and it stays cleared on the next visit", async () => {
    const storage = working()
    const a = await load(storage)
    const heard = vi.fn()
    a.onReadStateChange(heard)
    expect(a.markKnown(KEY, ["1", "2"])).toBeNull()
    a.markRead(KEY, ["1", "2"])
    expect(heard).toHaveBeenCalled()
    expect([...a.readState(KEY).seen]).toEqual(["1", "2"])
    // A poll in between does not bring them back; only a new item is unread.
    expect([...a.markKnown(KEY, ["1", "2", "3"])!]).toEqual(["1", "2"])
    expect(a.readState(KEY).seen.has("3")).toBe(false)
    expect(a.readState(KEY).seen.has("1")).toBe(true)
    const b = await load(storage)
    expect([...b.readState(KEY).seen]).toEqual(["1", "2"])
  })

  it("still clears when the browser refuses storage", async () => {
    const refuse = () => {
      throw new Error("denied")
    }
    const a = await load({ getItem: refuse, setItem: refuse })
    a.markKnown(KEY, ["1"])
    a.markRead(KEY, ["1"])
    a.markKnown(KEY, ["1", "2"])
    expect([...a.readState(KEY).seen]).toEqual(["1"])
  })
})

describe("R6-12 one count, one wording", () => {
  const shell = (data: unknown[], total: number, nextCursor: string | null) =>
    text(markup(ArchivedShell, { variant: "recruitment", data, tabs: null, intro: null, pager: { total, prevCursor: null, nextCursor, params: {} } }))

  it("the chip and the pager show the archived total, on one page and on several", async () => {
    for (let i = 0; i < 52; i++) {
      const id = idOf(await createCandidateAction(await entryForm("candidate", `Archived ${i}`)))
      if (i < 37) expect((await archiveLead({ id, reason: "Duplicate record" })).ok).toBe(true)
    }
    const one = await listArchivedLeads()
    if (!one.ok) throw new Error(one.error)
    expect(one.data.total).toBe(37)
    const html = shell(one.data.rows, one.data.total, one.data.nextCursor)
    expect(html).toContain("Archived records 37")
    expect(html).toMatch(/Showing 1–20 of 37 records/)
    expect(html).not.toContain("on this page")

    const active = await db.select({ id: s.leads.id }).from(s.leads).where(isNull(s.leads.archivedAt))
    for (const { id } of active.slice(0, 14)) expect((await archiveLead({ id, reason: "Duplicate record" })).ok).toBe(true)
    const many = await listArchivedLeads()
    if (!many.ok) throw new Error(many.error)
    expect(many.data).toMatchObject({ total: 51 })
    expect(many.data.rows).toHaveLength(50)
    const paged = shell(many.data.rows, many.data.total, many.data.nextCursor)
    expect(paged).toContain("Archived records 51")
    expect(paged).toMatch(/Showing 1–50 of 51/)
    const last = await listArchivedLeads(many.data.nextCursor)
    expect(last).toMatchObject({ ok: true, data: { total: 51 } })
  }, 120_000)

  it("archived business records report their total too", async () => {
    const { company } = await createCompany({ name: "Archive Total Co" })
    await archiveBdRecord({ kind: "company", id: company.id, reason: "Created by mistake" })
    const page = await listArchivedBdRecords()
    expect(page.total).toBe(page.rows.length)
    expect(page.total).toBeGreaterThan(0)
  })

  it("a later page with an unknown offset names both numbers", () => {
    const t = text(markup(BdCursorPager, { shown: 10, total: 60, prevCursor: "p", nextCursor: null, params: {}, path: "/x" }))
    expect(t).toMatch(/Showing 10 records on this page of 60 records/)
  })
})
