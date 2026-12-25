/** Final fix round of 2026-12-22, database side: quotes sent (R4-01), candidate saves (R4-02), follow-ups (R4-04). */
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { and, eq } from "drizzle-orm"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const { auth, fault } = vi.hoisted(() => ({
  auth: {
    user: { id: "r4-admin", name: "Admin", email: "r4-admin@example.com", role: "admin", activeOrganisationId: null as string | null },
  },
  fault: { before: [] as unknown[], afterCommit: [] as unknown[] },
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
// The real transaction, with failures injected either before it runs or after it has committed (a connection lost at COMMIT).
vi.mock("@/lib/organisation-context", async (original) => {
  const real = await original<typeof import("@/lib/organisation-context")>()
  return {
    ...real,
    withActiveOrganisationContext: async (...args: Parameters<typeof real.withActiveOrganisationContext>) => {
      const before = fault.before.shift()
      if (before) throw before
      const result = await real.withActiveOrganisationContext(...args)
      const after = fault.afterCommit.shift()
      if (after) throw after
      return result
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

async function quote(name: string) {
  const { company } = await createCompany({ name })
  const enquiry = await createEnquiry({ companyId: company.id, enquiryDate: today(), description: "Hiring" })
  return createQuotation({ enquiryId: enquiry.id, quoteDate: today(), description: "Hiring", amount: "1000", currency: "INR" })
}

describe("R4-01 quotes sent in the period", () => {
  const from = addDays(today(), -1)
  const to = addDays(today(), 1)
  const figures = async () => (await bdReport(from, to)).quotations

  it("counts a quotation sent and then accepted in the same week in both figures, once each", async () => {
    const start = await figures()
    const q = await quote("Sent And Accepted")
    expect(await figures()).toMatchObject({ created: start.created + 1, sent: start.sent, accepted: start.accepted })
    await decideQuotation({ quotationId: q.id, status: "Sent" })
    expect(await figures()).toMatchObject({ sent: start.sent + 1, accepted: start.accepted })
    await decideQuotation({ quotationId: q.id, status: "Accepted" })
    expect(await figures()).toMatchObject({ sent: start.sent + 1, accepted: start.accepted + 1 })
  })

  it("counts a quotation in the week it was sent, not the week it was accepted", async () => {
    const start = await figures()
    const before = (await bdReport(addDays(today(), -9), addDays(today(), -5))).quotations.sent
    const q = await quote("Sent Last Week")
    await decideQuotation({ quotationId: q.id, status: "Sent" })
    await db
      .update(s.bdQuotationHistory)
      .set({ changedAt: new Date(Date.now() - 7 * 86_400_000) })
      .where(and(eq(s.bdQuotationHistory.quotationId, q.id), eq(s.bdQuotationHistory.toStatus, "Sent")))
    await decideQuotation({ quotationId: q.id, status: "Accepted" })
    expect(await figures()).toMatchObject({ sent: start.sent, accepted: start.accepted + 1 })
    expect((await bdReport(addDays(today(), -9), addDays(today(), -5))).quotations.sent).toBe(before + 1)
  })
})

const coded = (code: string) => Object.assign(new Error("db"), { cause: Object.assign(new Error("pg"), { code }) })

describe("R4-02 candidate save survives a short outage and never doubles", () => {
  let n = 0
  beforeEach(() => {
    fault.before = []
    fault.afterCommit = []
  })
  async function form(type: "candidate" | "employer", name: string, patch: Record<string, string> = {}) {
    const label = `r4_${type}_${++n}`
    const [stage] = await db
      .insert(s.stageDefinitions)
      .values({ organisationId: TEST_ORG_ID, leadType: type, key: label, label, rank: 1, category: "open" })
      .returning()
    const [source] = await db.insert(s.leadSources).values({ organisationId: TEST_ORG_ID, name: label }).returning()
    const f = new FormData()
    const values = { leadType: type, name, enquiryDate: today(), sourceId: String(source.id), stageId: String(stage.id), ...patch }
    for (const [k, v] of Object.entries(values)) f.set(k, v)
    return f
  }
  const key = () => ({ submissionKey: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`, submissionAttempt: "1" })
  const count = async (name: string) => (await db.select({ id: s.leads.id }).from(s.leads).where(eq(s.leads.name, name))).length

  it.each([
    ["a full pool", coded("XX000")],
    ["a prepared statement lost by the pooler", coded("26000")],
    ["a pooler message with no code", new Error("EMAXCONNSESSION max clients reached in session mode")],
    ["an unnamed failure", new Error("odd")],
  ])("retries once by itself after %s", async (label, error) => {
    fault.before = [error]
    const name = `Retry ${label}`
    expect(await createCandidateAction(await form("candidate", name, key()))).toMatchObject({
      redirectTo: expect.stringContaining("lead="),
    })
    expect(await count(name)).toBe(1)
  })

  it("returns the saved record when the connection dropped after it was saved", async () => {
    for (const error of [coded("CONNECTION_CLOSED"), new Error("odd")]) {
      fault.afterCommit = [error]
      const name = `Commit drop ${n}`
      const result = await createCandidateAction(await form("candidate", name, { ...key(), phone: `98765000${10 + n}` }))
      expect(result?.error).toBeUndefined()
      expect(await count(name)).toBe(1)
    }
  })

  it.each(["candidate", "employer"] as const)("saves one %s when the same form is sent twice", async (type) => {
    const action = type === "candidate" ? createCandidateAction : createRecruitmentLeadAction
    const name = `Double click ${type}`
    const k = key()
    const both = await Promise.all([action(await form(type, name, k)), action(await form(type, name, { ...k, submissionAttempt: "2" }))])
    expect(both[0]?.redirectTo).toBeTruthy()
    expect(both[1]?.redirectTo).toBe(both[0]?.redirectTo)
    expect(await count(name)).toBe(1)
    const id = both[0]!.redirectTo!.split("lead=")[1]
    const audits = await db.select().from(s.auditLogs).where(eq(s.auditLogs.entityId, id))
    expect(audits).toHaveLength(1)
  })

  it("keeps separate forms separate, works without a key, and still warns about a known phone number", async () => {
    await createCandidateAction(await form("candidate", "Same Name", key()))
    await createCandidateAction(await form("candidate", "Same Name", key()))
    await createCandidateAction(await form("candidate", "Same Name"))
    expect(await count("Same Name")).toBe(3)

    await createCandidateAction(await form("candidate", "First Holder", { ...key(), phone: "9876511111" }))
    const k = key()
    const warned = await createCandidateAction(await form("candidate", "Second Holder", { ...k, phone: "9876511111" }))
    expect(warned?.fields?.confirmDuplicate).toMatch(/possible duplicate/)
    const confirmed = await createCandidateAction(
      await form("candidate", "Second Holder", { ...k, submissionAttempt: "2", phone: "9876511111", confirmDuplicate: "yes" }),
    )
    expect(confirmed?.redirectTo).toBeTruthy()
    expect(await count("Second Holder")).toBe(1)
  })

  it("says the server is busy, not 'unexpected', when the outage lasts, and does not repeat a real refusal", async () => {
    fault.before = Array.from({ length: 4 }, () => coded("08P01"))
    const busy = await createCandidateAction(await form("candidate", "Never Saved", key()))
    expect(busy?.error).toMatch(/server is busy.*nothing was saved.*DB_POOL_EXHAUSTED/)
    expect(fault.before).toHaveLength(0)
    fault.before = [coded("42501"), new Error("must not be reached")]
    expect((await createCandidateAction(await form("candidate", "Never Saved", key())))?.error).toMatch(/permission/)
    expect(fault.before).toHaveLength(1)
    expect(await count("Never Saved")).toBe(0)
  }, 15_000)

  it("does not hand another organisation's or person's record to a guessed key", async () => {
    const { submissionRecordId } = await import("@/lib/submission-id")
    expect(submissionRecordId(TEST_ORG_ID, "a", "k")).not.toBe(submissionRecordId(TEST_ORG_ID, "b", "k"))
    expect(submissionRecordId(TEST_ORG_ID, "a", "k")).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(submissionRecordId(TEST_ORG_ID, "a", " ")).toBeNull()
  })
})

describe("R4-04 Follow-ups shows Business Development tasks beside recruitment leads", () => {
  async function page(params: Record<string, string> = {}) {
    // The page is <Suspense><Content/></Suspense>: run the async part, then render what it returns.
    const content = (FollowUpsPage({ searchParams: Promise.resolve(params) }) as React.ReactElement<{ children: React.ReactElement }>).props
      .children
    const run = content.type as (p: unknown) => Promise<React.ReactElement>
    return renderToStaticMarkup(await run(content.props))
  }
  /** The number a tab or heading shows in brackets, the first time it is on the page. */
  const count = (html: string, label: string) => Number(new RegExp(`>${label} \\((\\d+)\\)<`).exec(html)?.[1])

  beforeAll(async () => {
    const [stage] = await db
      .insert(s.stageDefinitions)
      .values({ organisationId: TEST_ORG_ID, leadType: "candidate", key: "r4_open", label: "R4 open", rank: 1, category: "open" })
      .returning()
    await db.insert(s.leads).values({
      organisationId: TEST_ORG_ID,
      leadType: "candidate",
      name: "Lead Due Tomorrow",
      enquiryDate: today(),
      stageId: stage.id,
      nextFollowUpDate: addDays(today(), 1),
    })
    const task = async (company: string, scheduledDate: string) => {
      const created = await createCompany({ name: company })
      const enquiry = await createEnquiry({ companyId: created.company.id, enquiryDate: today(), description: "Hiring" })
      await addFollowUp({ enquiryId: enquiry.id, actualDate: today(), scheduledDate: addDays(today(), 30), outcome: "Connected" })
      await db
        .update(s.bdFollowUpTasks)
        .set({ scheduledDate })
        .where(and(eq(s.bdFollowUpTasks.enquiryId, enquiry.id), eq(s.bdFollowUpTasks.status, "Pending")))
      return enquiry.id
    }
    await task("BD Due Tomorrow", addDays(today(), 1))
    await task("BD Overdue", addDays(today(), -4))
    await task("BD Far Away", addDays(today(), 20))
    const gone = await task("BD Archived", addDays(today(), 1))
    await db.update(s.bdEnquiries).set({ archivedAt: new Date() }).where(eq(s.bdEnquiries.id, gone))
  })

  it("lists and counts both, each under its own heading", async () => {
    const overview = await followUpsOverview({ today: today(), days: 7, overdue: {}, due: {} })
    const html = await page()
    expect(html).toContain("Lead Due Tomorrow")
    expect(html).toContain("BD Due Tomorrow")
    expect(html).toContain("BD Overdue")
    expect(html).not.toMatch(/BD Far Away|BD Archived/)
    expect(count(html, "Next 7 days")).toBe(1 + overview.week)
    expect(count(html, "Overdue")).toBe(overview.overdue)
    expect(count(html, "All")).toBe(1 + overview.week + overview.overdue)
    const week = await page({ show: "week" })
    expect([count(week, "Recruitment leads"), count(week, "Business Development")]).toEqual([1, overview.week])
    const overdue = await page({ show: "overdue" })
    expect([count(overdue, "Recruitment leads"), count(overdue, "Business Development")]).toEqual([0, overview.overdue])
    expect(html).toContain("4 days overdue")
    expect(overview.dueList!.rows.some((r) => r.company.name === "BD Due Tomorrow")).toBe(true)
  })

  it("filters by tab, and shows leads alone when Business Development is switched off", async () => {
    const overdue = await page({ show: "overdue" })
    expect(overdue).toContain("BD Overdue")
    expect(overdue).not.toContain("BD Due Tomorrow")
    modules.bd = false
    const leadsOnly = await page()
    modules.bd = true
    expect(leadsOnly).toContain("Lead Due Tomorrow")
    expect(leadsOnly).not.toMatch(/BD Due Tomorrow|Business Development/)
    expect(count(leadsOnly, "Next 7 days")).toBe(1)
  })

  it("shows an employee only the enquiries assigned to them", async () => {
    auth.user.role = "employee"
    const own = await followUpsOverview({ today: today(), days: 7, overdue: {}, due: {} })
    auth.user.role = "admin"
    expect(own).toMatchObject({ overdue: 0, today: 0, week: 0, oldest: null, overdueList: null, dueList: null })
  })
})
