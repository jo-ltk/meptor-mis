/** Phase 1 of the UX audit (2026-12-24): employee Follow-ups access, badge = page count, work order edit section, Weekly MIS conversion rate. */
import { readFileSync } from "node:fs"
import { PGlite } from "@electric-sql/pglite"
import { eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const auth = vi.hoisted(() => ({ user: { id: "p1-admin", name: "Admin", email: "p1-admin@example.com", role: "admin", activeOrganisationId: null } }))
// Sign-in is replaced; the permission decisions (and where a refused reader is sent) are the real ones.
vi.mock("@/lib/session", async () => {
  const { can } = await import("@/lib/permissions")
  type P = Parameters<typeof can>[1]
  class PermissionError extends Error {
    constructor(message = "You do not have permission to do this.") {
      super(message)
    }
  }
  class SessionEndedError extends PermissionError {}
  const requirePage = async (permission: P = "reports:view") => {
    if (!can(auth.user.role, permission)) throw new Error("REDIRECT:/dashboard/business-development?denied=1")
    return auth.user
  }
  return {
    PermissionError,
    SessionEndedError,
    getCurrentUser: async () => auth.user,
    getRequestUser: () => undefined,
    withRequestUser: async (_u: unknown, fn: () => Promise<unknown>) => fn(),
    requirePage,
    requireAreaPage: async (_part: string, permission?: P) => requirePage(permission),
    requirePermission: async (permission: P) => {
      if (!can(auth.user.role, permission)) throw new PermissionError("You do not have permission to do this.")
      return auth.user
    },
    requireLeadTypeModule: async () => {},
  }
})
const modules = vi.hoisted(() => ({ bd: true }))
vi.mock("@/lib/modules/access", async (original) => ({
  ...(await original<typeof import("@/lib/modules/access")>()),
  isModuleEnabledFor: async () => modules.bd,
}))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (fn: unknown) => fn }))
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`)
  },
  useRouter: () => ({ refresh: () => {}, push: () => {} }),
  usePathname: () => "/dashboard/follow-ups",
}))
vi.mock("server-only", () => ({}))
vi.mock("@/components/data-freshness", () => ({ DataFreshness: () => null }))

import { createElement as h } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { completeBdFollowUpAction, completeLeadFollowUpAction } from "@/app/(app)/dashboard/follow-ups/actions"
import FollowUpsPage from "@/app/(app)/dashboard/follow-ups/page"
import { WorkOrderEditForm } from "@/app/(app)/dashboard/work/[id]/work-forms"
import { PaidAdsBlock } from "@/components/client-mis-blocks"
import { PlatformHeadline } from "@/components/sdk/platform"
import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { DEFAULT_STAGES } from "@/lib/config/defaults"
import { addDays, today } from "@/lib/dates"
import type { LeadType } from "@/lib/domain"
import { navBadges } from "@/lib/follow-up-badge"
import { clearOrgRenderContextCache } from "@/lib/org-render-context"
import { clientBlocks } from "@/lib/reporting/client"
import { MisEngine, type REvent, type RLead, type RStage } from "@/lib/reporting/engine"
import { monthly, platformSummary, previousRange, weekly } from "@/lib/reporting/reports"
import { ensureTestUserWithOrg, TEST_ORG_ID } from "./helpers/tenant-fixture"

const org = TEST_ORG_ID
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")

describe("Follow-ups: who may open it, and the badge", () => {
  let client: PGlite
  let db: Db
  const task: Record<string, { enquiryId: string; taskId: string }> = {}
  const LATE = addDays(today(), -3)
  const actAs = (role: string, id = `p1-${role}`) => {
    auth.user = { id, name: id, email: `${id}@example.com`, role, activeOrganisationId: null }
  }
  async function page(params: Record<string, string> = {}) {
    const content = (FollowUpsPage({ searchParams: Promise.resolve(params) }) as React.ReactElement<{ children: React.ReactElement }>).props.children
    return text(renderToStaticMarkup(await (content.type as (p: unknown) => Promise<React.ReactElement>)(content.props)))
  }
  /** The page's own "Overdue" and "Today" tabs, added up. */
  async function onPage() {
    const t = await page()
    if (t.includes("all caught up")) return 0
    const tab = (label: string) => Number(new RegExp(`${label} \\((\\d+)\\)`).exec(t)![1])
    return tab("Overdue") + tab("Today")
  }
  const badge = async () => (await navBadges(auth.user as never))["/dashboard/follow-ups"]?.count
  const setting = async (key: string, value: unknown) => {
    await db
      .insert(s.settings)
      .values({ organisationId: org, key, value: value as never })
      .onConflictDoUpdate({ target: [s.settings.organisationId, s.settings.key], set: { value: value as never } })
    clearOrgRenderContextCache()
  }

  beforeAll(async () => {
    client = new PGlite()
    db = drizzle({ client, schema: s }) as unknown as Db
    setDbForTests(db)
    await runMigrations(db, "pglite")
    await ensureDefaults(db)
    for (const [id, role] of [["p1-admin", "admin"], ["p1-manager", "manager"], ["p1-viewer", "viewer"], ["p1-employee", "employee"], ["p1-other", "employee"]])
      await ensureTestUserWithOrg(db, { id, name: id, email: `${id}@example.com`, role })

    const stage: Record<string, number> = {}
    for (const [type, category, rank] of [["candidate", "open", 1], ["candidate", "on_hold", null], ["candidate", "won", 9], ["candidate", "lost", null], ["hr_service", "open", 1]] as const) {
      const key = `p1_${type}_${category}`
      const [row] = await db.insert(s.stageDefinitions).values({ organisationId: org, leadType: type, key, label: key, rank, category }).returning()
      stage[key] = row.id
    }
    const lead = async (name: string, stageKey: string, nextFollowUpDate: string | null, patch: Partial<typeof s.leads.$inferInsert> = {}) => {
      const [row] = await db
        .insert(s.leads)
        .values({ organisationId: org, leadType: "candidate", externalId: name, name, platform: "google", enquiryDate: LATE, stageId: stage[stageKey], nextFollowUpDate, ...patch } as typeof s.leads.$inferInsert)
        .returning()
      return row.id
    }
    await lead("Open late", "p1_candidate_open", LATE)
    await lead("Open today", "p1_candidate_open", today())
    await lead("Open tomorrow", "p1_candidate_open", addDays(today(), 1)) // not due yet
    await lead("Held late", "p1_candidate_on_hold", LATE)
    await lead("Won late", "p1_candidate_won", LATE) // finished
    await lead("Lost late", "p1_candidate_lost", LATE) // finished
    await lead("Archived late", "p1_candidate_open", LATE, { archivedAt: new Date() })
    await lead("Demo late", "p1_candidate_open", LATE, { isDemo: true })
    const hr = await lead("HR late", "p1_hr_service_open", null, { leadType: "hr_service" })
    await db.insert(s.hrServiceLeads).values({ organisationId: org, leadId: hr, followUpDate: LATE } as typeof s.hrServiceLeads.$inferInsert)

    const enquiry = async (name: string, assigneeId: string, date: string, archivedCompany = false) => {
      const [c] = await db
        .insert(s.bdCompanies)
        .values({ organisationId: org, name, createdBy: "p1-admin", ...(archivedCompany ? { archivedAt: new Date() } : {}) } as typeof s.bdCompanies.$inferInsert)
        .returning()
      const [e] = await db
        .insert(s.bdEnquiries)
        .values({ organisationId: org, companyId: c.id, enquiryDate: LATE, description: name, status: "New", assigneeId, createdBy: "p1-admin" } as typeof s.bdEnquiries.$inferInsert)
        .returning()
      const [t] = await db
        .insert(s.bdFollowUpTasks)
        .values({ organisationId: org, enquiryId: e.id, scheduledDate: date, nextAction: "Call back", status: "Pending", createdBy: "p1-admin" } as typeof s.bdFollowUpTasks.$inferInsert)
        .returning()
      task[name] = { enquiryId: e.id, taskId: t.id }
    }
    await enquiry("Mine Late Ltd", "p1-employee", LATE)
    await enquiry("Mine Today Ltd", "p1-employee", today())
    await enquiry("Mine Archived Ltd", "p1-employee", LATE, true)
    await enquiry("Someone Elses Ltd", "p1-other", LATE)
  }, 120_000)
  afterAll(async () => {
    setDbForTests(undefined)
    await client.close()
  })
  beforeEach(() => {
    modules.bd = true
  })

  it("an employee opens the page and sees only the follow-ups assigned to them, never recruitment leads", async () => {
    actAs("employee")
    const t = await page()
    expect(t).toContain("Mine Late Ltd")
    expect(t).toContain("Mine Today Ltd")
    expect(t).not.toContain("Someone Elses Ltd")
    expect(t).not.toContain("Mine Archived Ltd")
    for (const lead of ["Open late", "Open today", "Held late", "HR late"]) expect(t).not.toContain(lead)
    expect(t).not.toMatch(/recruitment/i)
    expect(t).toContain("Complete")
    for (const show of ["overdue", "today", "week"]) await expect(page({ show })).resolves.toContain("Follow-ups")
  })

  it("roles with report access still see leads and every BD follow-up; only roles that may change leads can complete them", async () => {
    for (const role of ["admin", "manager", "viewer"]) {
      actAs(role)
      const t = await page()
      for (const name of ["Open late", "Held late", "HR late", "Mine Late Ltd", "Someone Elses Ltd"]) expect(t, `${role}: ${name}`).toContain(name)
      expect(t.includes("Complete"), role).toBe(role !== "viewer")
    }
  })

  it("the badge is the page's overdue + due today for every role", async () => {
    // 3 late leads (one On Hold, one with only an HR follow-up date) + 1 today; 3 BD tasks, 2 of them the employee's.
    for (const [role, expected] of [["admin", 7], ["manager", 7], ["viewer", 7], ["employee", 2]] as const) {
      actAs(role)
      expect(await onPage(), `${role} page`).toBe(expected)
      expect(await badge(), `${role} badge`).toBe(expected)
    }
  })

  it("they still agree when On Hold is left out, Business Development is off, or demo data is shown", async () => {
    actAs("manager")
    await setting("overdueIncludesOnHold", false)
    expect([await onPage(), await badge()]).toEqual([6, 6])
    await setting("overdueIncludesOnHold", true)
    modules.bd = false
    expect([await onPage(), await badge()]).toEqual([4, 4])
    modules.bd = true
    await setting("dataMode", "demo")
    expect([await onPage(), await badge()]).toEqual([4, 4]) // the demo lead + 3 BD tasks
    await setting("dataMode", "live")
  })

  it("an employee completes their own follow-up and the badge follows; other people's records stay refused", async () => {
    actAs("employee")
    const form = (v: Record<string, string>) => {
      const f = new FormData()
      for (const [k, x] of Object.entries(v)) f.set(k, x)
      return f
    }
    const [lead] = await db.select().from(s.leads).where(eq(s.leads.name, "Open late"))
    expect((await completeLeadFollowUpAction(form({ id: lead.id, date: LATE, nextDate: "" }))).error).toBeTruthy()
    expect((await completeBdFollowUpAction(form({ ...task["Someone Elses Ltd"], outcome: "Connected" }))).error).toBeTruthy()
    expect([await onPage(), await badge()]).toEqual([2, 2])
    expect(await completeBdFollowUpAction(form({ ...task["Mine Late Ltd"], outcome: "Connected" }))).toEqual({})
    expect([await onPage(), await badge()]).toEqual([1, 1])
    const [after] = await db.select().from(s.leads).where(eq(s.leads.id, lead.id))
    expect(after.nextFollowUpDate).toBe(LATE)
  })
})

describe("Work order: who does it, and when", () => {
  it("is one popup that holds the form directly", () => {
    const html = renderToStaticMarkup(
      h(WorkOrderEditForm, { work: { id: "w1", assigneeId: null, startDate: null, expectedEndDate: null, description: "Scope" }, employees: [{ id: "e1", name: "Asha" }] }),
    )
    expect(html).not.toMatch(/<details|<summary/)
    for (const label of ["Assign to employee", "Start date", "Expected end", "Description", "Save work order"]) expect(html).toContain(label)
    const page = readFileSync("src/app/(app)/dashboard/work/[id]/page.tsx", "utf8")
    expect(page.match(/title="Who does it, and when"[^>]*>\s*<WorkOrderEditForm/g)).toHaveLength(1)
  })
})

describe("Weekly MIS conversion rate", () => {
  let id = 0
  // Ranks as the database bootstrap assigns them.
  const STAGES: RStage[] = (["candidate", "employer", "hr_service"] as LeadType[]).flatMap((t) => {
    let rank = 0
    return DEFAULT_STAGES[t].map((d, i) => ({
      id: ++id, leadType: t, key: d.key, label: d.label, rank: d.category === "open" || d.category === "won" ? ++rank : null,
      category: d.category, reportLabel: d.reportLabel ?? null, sortOrder: i, isActive: true,
    }))
  })
  const wonOf = (t: LeadType) => STAGES.filter((x) => x.leadType === t && x.category === "won").sort((a, b) => (b.rank ?? 0) - (a.rank ?? 0))[0]
  const lead = (name: string, enquiryDate: string, type: LeadType = "candidate"): RLead => ({
    id: name, type, externalId: name, name, platform: "google", sourceName: "Google Ads", enquiryDate, stageId: wonOf(type).id, assignedTo: null, location: null,
    serviceType: type === "hr_service" ? "Payroll" : null, nonConversionReason: null, nextFollowUp: null, positionsRequired: null, conversionStatus: null,
  })
  const won = (l: RLead, date: string): REvent => ({ leadId: l.id, stageId: wonOf(l.type).id, source: "confirmed", date, observedFrom: null })
  const WEEK = { from: "2026-11-09", to: "2026-11-15" }
  const NEXT = { from: "2026-11-16", to: "2026-11-22" }
  const engine = (rows: [RLead, string | null][]) =>
    new MisEngine({
      stages: STAGES, leads: rows.map(([l]) => l), events: rows.flatMap(([l, d]) => (d ? [won(l, d)] : [])), income: [], payments: [], targets: [], fxRates: [],
      settings: { baseCurrency: "INR", currencies: ["INR"], overdueIncludesOnHold: true, weekStartDay: 1, fyStartMonth: 4 }, today: "2026-11-30", lastImportDate: null,
    })
  const summary = (m: MisEngine, r = WEEK) => platformSummary(m, r, previousRange(r), "same-week")

  // The audit's case: one new enquiry, two conversions of leads that enquired weeks earlier.
  const audit = engine([[lead("old1", "2026-10-05"), "2026-11-10"], [lead("old2", "2026-10-12"), "2026-11-11"], [lead("new", "2026-11-10"), null]])

  it("older leads converting this week no longer give 200%; they still count under Converted", () => {
    const { total } = summary(audit)
    expect(total.converted.value).toBe(2)
    expect(total.enquiries.value).toBe(1)
    expect(total.conversionRate.value).toBe(0)
    expect(total.convertedEnquiries?.value).toBe(0)
  })

  it("counts the week's own enquiries that converted in the week, including on its first and last day", () => {
    const m = engine([
      [lead("a", WEEK.from), WEEK.to],
      [lead("b", WEEK.to), WEEK.to],
      [lead("c", "2026-11-10"), NEXT.from], // converted a week later: not this week's
      [lead("d", "2026-11-10"), null],
      [lead("old", "2026-10-01"), "2026-11-12"],
    ])
    expect(summary(m).total.conversionRate.value).toBe(50)
    const next = summary(m, NEXT).total
    expect(next.conversionRate).toEqual({ value: null, previous: 50 }) // nothing to divide by, not 0% or infinity
    expect(next.converted.value).toBe(1)
  })

  it("never leaves 0-100% on the headline, HR services or the client blocks, on screen or in the export's figures", () => {
    const m = engine([
      [lead("h-old1", "2026-10-01", "hr_service"), "2026-11-10"],
      [lead("h-old2", "2026-10-01", "hr_service"), "2026-11-10"],
      [lead("h-new", "2026-11-10", "hr_service"), "2026-11-12"],
      [lead("e-old", "2026-10-01", "employer"), "2026-11-10"],
      [lead("e-new", "2026-11-10", "employer"), null],
    ])
    const cb = clientBlocks(m, WEEK, previousRange(WEEK), [], "same-week")
    const s1 = summary(m)
    const rates = [
      ...s1.platforms.map((p) => p.conversionRate.value),
      ...weekly(m, WEEK).services.map((x) => x.conversionRate),
      cb.hr.conversionRate,
      ...cb.paid.platforms.flatMap((p) => [p.conversionRate, ...p.types.map((t) => t.conversionRate)]),
      cb.comparison.find((r) => r.label.startsWith("Overall conversion rate"))!.current,
    ].filter((x) => x !== null)
    expect(rates.length).toBeGreaterThan(5)
    for (const x of rates) {
      expect(x).toBeGreaterThanOrEqual(0)
      expect(x).toBeLessThanOrEqual(100)
    }
    expect(s1.total.conversionRate.value).toBe(50) // h-new of h-new + e-new
    expect(weekly(m, WEEK).services[0]).toMatchObject({ enquiries: 1, converted: 3, conversionRate: 100 })
    expect(text(renderToStaticMarkup(h(PaidAdsBlock, { paid: cb.paid, previousLabel: "Week 45" })))).toMatch(/Total Paid Ads 2 0 4 50\.0%/)
  })

  it("the card says what the rate counts; the Monthly MIS figures are unchanged", () => {
    const card = text(renderToStaticMarkup(h(PlatformHeadline, { summary: summary(audit), noun: "week" })))
    expect(card).toContain("0.0% 0 of 1 new enquiry")
    expect(card).not.toContain("200")
    const nov = { from: "2026-11-01", to: "2026-11-30" }
    const month = platformSummary(audit, nov).total
    expect(month.convertedEnquiries).toBeUndefined()
    expect(month.conversionRate.value).toBe(monthly(audit, "2026-11-15").rows.find((r) => r.label === "Overall conversion rate %")!.current)
  })
})
