/** The Candidates page: what the URL asks for, the list query, and the two quick actions (change stage, plan a follow-up). */
import { PGlite } from "@electric-sql/pglite"
import { and, eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

type TestUser = { id: string; name: string; email: string; role: string; activeOrganisationId: string | null }
const { authState } = vi.hoisted(() => ({ authState: { currentUser: null as null | TestUser } }))
vi.mock("@/lib/session", async () => {
  const { can } = await import("@/lib/permissions")
  class PermissionError extends Error {}
  class SessionEndedError extends PermissionError {}
  return {
    PermissionError,
    SessionEndedError,
    getCurrentUser: async () => authState.currentUser,
    getRequestUser: () => undefined,
    withRequestUser: async (_user: unknown, fn: () => Promise<unknown>) => fn(),
    requirePermission: async (permission: Parameters<typeof can>[1]) => {
      if (!authState.currentUser) throw new SessionEndedError("Your session has ended.")
      if (!can(authState.currentUser.role, permission)) throw new PermissionError("You do not have permission to do this.")
      return authState.currentUser
    },
    requireLeadTypeModule: async () => {},
  }
})
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (fn: unknown) => fn }))
vi.mock("next/navigation", () => ({ redirect: vi.fn(), notFound: vi.fn() }))
vi.mock("server-only", () => ({}))

import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { changeLeadAssignee, changeLeadFollowUp, changeLeadStage } from "@/app/(app)/dashboard/leads/lead-changes-actions"
import { addDays, today as todayFn } from "@/lib/dates"
import { CANDIDATE_PAGE_SIZE, candidateList, candidateSuggestions } from "@/lib/recruitment/candidate-list"
import { candidateQuery, UNASSIGNED } from "@/lib/recruitment/candidate-view"
import { ensureTestOrganisation, ensureTestUserWithOrg, TEST_ORG_ID } from "./helpers/tenant-fixture"

const ORG_B = "00000000-0000-0000-0000-0000000000b2"
const admin: TestUser = {
  id: "cand-admin",
  name: "Admin",
  email: "cand-admin@test.local",
  role: "admin",
  activeOrganisationId: TEST_ORG_ID,
}
const viewer: TestUser = { ...admin, id: "cand-viewer", email: "cand-viewer@test.local", role: "viewer" }
const outsider: TestUser = { ...admin, id: "cand-out", email: "cand-out@test.local", activeOrganisationId: ORG_B }
const today = todayFn()

let client: PGlite
let db: Db
let stages: (typeof s.stageDefinitions.$inferSelect)[] = []
let stagesB: typeof stages = []
const byCategory = (c: string, list = stages) =>
  list.filter((x) => x.category === c && x.isActive).sort((a, b) => a.sortOrder - b.sortOrder)

type NewLead = Partial<typeof s.leads.$inferInsert>
async function add(name: string, extra: NewLead = {}) {
  const [row] = await db
    .insert(s.leads)
    .values({
      organisationId: TEST_ORG_ID,
      leadType: "candidate",
      name,
      enquiryDate: today,
      platform: "other",
      stageId: byCategory("open")[0].id,
      ...extra,
    } as typeof s.leads.$inferInsert)
    .returning()
  return row
}
const list = (extra: Partial<Parameters<typeof candidateList>[1]> = {}) =>
  candidateList(db, { organisationId: TEST_ORG_ID, isDemo: false, today, overdueIncludesOnHold: false, ...extra })
const names = async (extra: Parameters<typeof list>[0] = {}) => (await list(extra)).rows.map((r) => r.name)
const read = async (id: string) => (await db.select().from(s.leads).where(eq(s.leads.id, id)))[0]
const version = (row: { updatedAt: Date }) => row.updatedAt.toISOString()
type Changed = Omit<Parameters<typeof changeLeadStage>[0], "type">
const changeCandidateStage = (x: Changed) => changeLeadStage({ type: "candidate", ...x })
const setCandidateFollowUp = ({ date, ...x }: { id: string; version: string; date: string }) =>
  changeLeadFollowUp({ type: "candidate", done: false, note: "", nextDate: date, ...x })
const failure = async (p: Promise<{ ok: boolean; error?: string }>) => {
  const r = await p
  expect(r.ok).toBe(false)
  return r.error ?? ""
}

beforeAll(async () => {
  client = new PGlite()
  db = drizzle(client, { schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureTestOrganisation(db)
  await ensureTestOrganisation(db, [], { id: ORG_B, name: "Org B", slug: "org-b-cand" })
  await ensureDefaults(db)
  await ensureTestUserWithOrg(db, admin)
  await ensureTestUserWithOrg(db, viewer)
  await ensureTestUserWithOrg(db, outsider, ORG_B)
  for (const organisationId of [TEST_ORG_ID, ORG_B])
    await db.insert(s.stageDefinitions).values(
      (
        [
          ["New", 1, "open", null],
          ["Contacted", 2, "open", null],
          ["Interview", 3, "open", "interview_date"],
          ["Joined", 4, "won", null],
          ["Rejected", null, "lost", null],
        ] as const
      ).map(([label, rank, category, dateField], i) => ({
        organisationId,
        leadType: "candidate" as const,
        key: `cand_${label.toLowerCase()}`,
        label,
        rank,
        category,
        dateField,
        sortOrder: 100 + i,
      })),
    )
  const all = await db.select().from(s.stageDefinitions).where(eq(s.stageDefinitions.leadType, "candidate"))
  stages = all.filter((x) => x.organisationId === TEST_ORG_ID && x.key.startsWith("cand_"))
  stagesB = all.filter((x) => x.organisationId === ORG_B && x.key.startsWith("cand_"))
}, 180_000)
afterAll(async () => {
  setDbForTests(undefined)
  await client?.close()
})
beforeEach(async () => {
  authState.currentUser = admin
  await db.delete(s.leads)
})

describe("candidateQuery", () => {
  const q = (o: Record<string, string>) => candidateQuery((k) => o[k])
  it("shows everyone, newest first, by default and for unknown values", () => {
    const plain = { search: "", view: "all", stageId: null, owner: "", sort: "newest" }
    expect(q({})).toEqual(plain)
    expect(q({ view: "x", stage: "1 OR 1=1", sort: "y" })).toEqual(plain)
  })
  it("a stage replaces a view it could contradict, but not Follow-up due", () => {
    expect(q({ view: "closed", stage: "3" })).toMatchObject({ view: "all", stageId: 3 })
    expect(q({ view: "due", stage: "3" })).toMatchObject({ view: "due", stageId: 3 })
  })
})

describe("candidateList", () => {
  it("finds a candidate by name, position, part of the phone number however it is written, and stage", async () => {
    await add("Priya Nair", { phone: "+91 98470-12345", jobRole: "Staff nurse", email: "priya@example.com" })
    await add("Arun Das", { phone: "9000000000", jobRole: "Driver" })
    for (const search of ["priya", "NURSE", "4701", "98470 12345", "+91 98470 12345", "priya@example"])
      expect(await names({ search }), search).toEqual(["Priya Nair"])
    expect(await names({ search: byCategory("open")[0].label })).toHaveLength(2)
    expect(await names({ search: "%" })).toEqual([])
  })

  it("splits candidates into views and counts them", async () => {
    await add("Late", { nextFollowUpDate: addDays(today, -2) })
    await add("Today", { nextFollowUpDate: today })
    await add("Later", { nextFollowUpDate: addDays(today, 5) })
    await add("Joined", { stageId: byCategory("won")[0].id, nextFollowUpDate: addDays(today, -9) })
    await add("Out", { stageId: byCategory("lost")[0].id })
    const all = await list()
    expect(all.counts).toEqual({ all: 5, due: 2, active: 3, joined: 1, closed: 1 })
    expect(all.rows.find((r) => r.name === "Joined")?.nextFollowUp).toBeNull()
    expect(await names({ view: "due", sort: "followup" })).toEqual(["Late", "Today"])
    expect(await names({ view: "joined" })).toEqual(["Joined"])
    expect(await names({ view: "closed" })).toEqual(["Out"])
    expect((await names({ sort: "followup" })).slice(0, 3)).toEqual(["Late", "Today", "Later"])
  })

  it("filters by stage, person and period", async () => {
    await add("A", { assignedTo: "Meera" })
    await add("B", { assignedTo: " ", enquiryDate: addDays(today, -40) })
    await add("C", { stageId: byCategory("lost")[0].id })
    expect(await names({ owner: "Meera" })).toEqual(["A"])
    expect((await names({ owner: UNASSIGNED })).sort()).toEqual(["B", "C"])
    expect(await names({ stageId: byCategory("lost")[0].id })).toEqual(["C"])
    expect(await names({ period: { from: addDays(today, -50), to: addDays(today, -30) } })).toEqual(["B"])
    expect((await list()).owners).toEqual(["Meera"])
  })

  it("counts the tabs and stages in the dates the list shows", async () => {
    await add("New", { assignedTo: "Meera", nextFollowUpDate: today })
    await add("Old", { enquiryDate: addDays(today, -40), nextFollowUpDate: addDays(today, -1) })
    await add("Old out", { enquiryDate: addDays(today, -35), stageId: byCategory("lost")[0].id })
    const old = await list({ period: { from: addDays(today, -50), to: addDays(today, -30) } })
    expect(old.counts).toEqual({ all: 2, due: 1, active: 1, joined: 0, closed: 1 })
    expect(old.total).toBe(old.counts.all)
    expect(old.stages.reduce((sum, x) => sum + x.count, 0)).toBe(2)
    // The person filter still offers everyone.
    expect(old.owners).toEqual(["Meera"])
    expect((await list()).counts.all).toBe(3)
  })

  it("pages forward and back without repeating or losing anyone", async () => {
    const n = CANDIDATE_PAGE_SIZE + 7
    for (let i = 0; i < n; i++) await add(`P${String(i).padStart(3, "0")}`)
    for (const sort of ["newest", "name", "followup"] as const) {
      const one = await list({ sort })
      const two = await list({ sort, cursor: one.nextCursor })
      expect([one.total, one.rows.length, one.offset, two.rows.length, two.offset]).toEqual([
        n,
        CANDIDATE_PAGE_SIZE,
        0,
        7,
        CANDIDATE_PAGE_SIZE,
      ])
      expect(new Set([...one.rows, ...two.rows].map((r) => r.id)).size).toBe(n)
      expect(two.nextCursor).toBeNull()
      expect((await list({ sort, cursor: two.prevCursor })).rows.map((r) => r.id)).toEqual(one.rows.map((r) => r.id))
    }
    // The same for a search, where the first page counts the matches itself.
    await add("Somebody else")
    for (const sort of ["newest", "name", "followup"] as const) {
      const one = await list({ sort, search: "p0" })
      const two = await list({ sort, search: "p0", cursor: one.nextCursor })
      expect([one.total, two.total, one.rows.length, two.rows.length, two.offset]).toEqual([n, n, CANDIDATE_PAGE_SIZE, 7, CANDIDATE_PAGE_SIZE])
      expect(new Set([...one.rows, ...two.rows].map((r) => r.id)).size).toBe(n)
    }
    expect((await list({ search: "p0", view: "joined" })).total).toBe(0)
    expect((await list({ search: "nobody" })).total).toBe(0)
    await db.delete(s.leads).where(eq(s.leads.name, "Somebody else"))
    expect((await names({ sort: "name" }))[0]).toBe("P000")
    expect((await names())[0]).toBe(`P${n - 1}`.replace(/^P(\d\d)$/, "P0$1"))
  }, 60_000)

  it("keeps other organisations, demo data, other lead types and archived records out", async () => {
    await add("Mine")
    await add("Theirs", { organisationId: ORG_B, stageId: byCategory("open", stagesB)[0].id })
    await add("Demo", { isDemo: true })
    await add("Gone mine", { archivedAt: new Date(), archivedBy: admin.id, archiveReason: "test" })
    const r = await list()
    expect(r.rows.map((x) => x.name)).toEqual(["Mine"])
    expect(r.counts.all).toBe(1)
    expect(r.archived).toEqual([])
    expect((await list({ search: "mine" })).archived.map((x) => x.name)).toEqual(["Gone mine"])
  })

  it("suggests positions in use, each once, and only the real team to assign to", async () => {
    await add("A", { jobRole: "Nurse", assignedTo: "Meera" })
    await add("B", { jobRole: " nurse " })
    await add("C", { jobRole: "Driver", organisationId: ORG_B, stageId: byCategory("open", stagesB)[0].id })
    const r = await candidateSuggestions(db, { organisationId: TEST_ORG_ID, isDemo: false })
    expect(r.jobRoles.map((x) => x.toLowerCase())).toEqual(["nurse"])
    expect(r.team).toContain("Admin")
    expect(r.team).not.toContain("Meera")
  })

  it("offers a person added a moment ago at once, although the position words are kept for a minute", async () => {
    const scope = { organisationId: TEST_ORG_ID, isDemo: false }
    expect((await candidateSuggestions(db, scope)).team).not.toContain("Just Added")
    await ensureTestUserWithOrg(db, { id: "cand-new", name: "Just Added" })
    expect((await candidateSuggestions(db, scope)).team).toContain("Just Added")
  })
})

describe("changeCandidateStage", () => {
  const input = (lead: { id: string; updatedAt: Date }, stageId: number, extra = {}) => ({
    id: lead.id,
    version: version(lead),
    stageId,
    date: today,
    reason: "",
    ...extra,
  })

  it("moves the candidate, records the history and returns the new version", async () => {
    const lead = await add("Move me", { enquiryDate: addDays(today, -3) })
    const to = byCategory("open").at(-1)!
    const r = await changeCandidateStage(input(lead, to.id))
    if (!r.ok) throw new Error(r.error)
    const now = await read(lead.id)
    expect(now.stageId).toBe(to.id)
    expect(r.data).toMatchObject({ stage: to.label, version: version(now) })
    expect(now.updatedAt.getTime()).toBeGreaterThan(lead.updatedAt.getTime())
    const events = await db
      .select()
      .from(s.leadStageEvents)
      .where(and(eq(s.leadStageEvents.leadId, lead.id), eq(s.leadStageEvents.stageId, to.id)))
    expect(events).toMatchObject([{ eventDate: today, eventSource: "confirmed" }])
    if (to.dateField) expect(now.milestoneDates[to.dateField]).toBe(today)
    // The copy from before the move is refused.
    expect(await failure(changeCandidateStage(input(lead, byCategory("open")[0].id)))).toMatch(/someone else changed/i)
  })

  it("a closed candidate keeps the reason and has no follow-up", async () => {
    const lead = await add("Close me", { nextFollowUpDate: addDays(today, 2) })
    expect(await failure(changeCandidateStage(input(lead, byCategory("lost")[0].id)))).toMatch(/Confirm this change/)
    const r = await changeCandidateStage(input(lead, byCategory("lost")[0].id, { reason: "Other offer", confirmed: true }))
    expect(r.ok).toBe(true)
    expect(await read(lead.id)).toMatchObject({ nextFollowUpDate: null, nonConversionReason: "Other offer" })
  })

  it("refuses the same stage, a future date, a date before the enquiry and another organisation's stage", async () => {
    const lead = await add("Stay")
    const other = byCategory("open")[1].id
    await failure(changeCandidateStage(input(lead, lead.stageId)))
    await failure(changeCandidateStage(input(lead, other, { date: addDays(today, 1) })))
    await failure(changeCandidateStage(input(lead, other, { date: addDays(today, -1) })))
    await failure(changeCandidateStage(input(lead, stagesB[0].id)))
    expect((await read(lead.id)).updatedAt).toEqual(lead.updatedAt)
  })

  it("refuses a viewer, another organisation and an archived candidate", async () => {
    const lead = await add("Protected")
    const other = byCategory("open")[1].id
    authState.currentUser = viewer
    await failure(changeCandidateStage(input(lead, other)))
    await failure(setCandidateFollowUp({ id: lead.id, version: version(lead), date: today }))
    authState.currentUser = outsider
    await failure(changeCandidateStage(input(lead, byCategory("open", stagesB)[1].id)))
    await failure(setCandidateFollowUp({ id: lead.id, version: version(lead), date: today }))
    authState.currentUser = admin
    const gone = await add("Archived", { archivedAt: new Date(), archivedBy: admin.id, archiveReason: "test" })
    expect(await failure(changeCandidateStage(input(gone, other)))).toMatch(/archived/i)
    expect((await read(lead.id)).stageId).toBe(lead.stageId)
  })
})

describe("the CV share shown on a row", () => {
  it("is the one that needs something first, never a finished one or one with an archived employer", async () => {
    const employer = async (name: string, extra: NewLead = {}) => add(name, { leadType: "employer", ...extra })
    const [good, gone] = [await employer("Good Co"), await employer("Gone Co", { archivedAt: new Date(), archiveReason: "test" })]
    const cv = (candidateLeadId: string, employerLeadId: string, x: Partial<typeof s.candidateSubmissions.$inferInsert> = {}) =>
      db.insert(s.candidateSubmissions).values({ organisationId: TEST_ORG_ID, candidateLeadId, employerLeadId, sharedDate: today, ...x })
    const [busy, over, plain] = [await add("Busy"), await add("Over"), await add("Plain")]
    await cv(busy.id, good.id)
    await cv(busy.id, good.id, { sharedDate: addDays(today, -3), interviewStage: "interview_scheduled", interviewDate: addDays(today, -1) })
    await cv(busy.id, gone.id, { outcome: "selected" })
    await cv(over.id, good.id, { outcome: "rejected" })
    await cv(over.id, gone.id)
    const shares = Object.fromEntries((await list()).rows.map((r) => [r.id, r.share]))
    expect(shares[busy.id]).toMatchObject({ interviewStage: "interview_scheduled", interviewDate: addDays(today, -1) })
    expect(shares[over.id]).toBeNull()
    expect(shares[plain.id]).toBeNull()
  })
})

describe("changeLeadAssignee", () => {
  const assign = (lead: { id: string }, version: string, assignedTo: string) =>
    changeLeadAssignee({ type: "candidate", id: lead.id, version, assignedTo })

  it("assigns to someone in the team and back to nobody, and keeps who changed it", async () => {
    const lead = await add("Assign me")
    const r = await assign(lead, version(lead), "Admin")
    if (!r.ok) throw new Error(r.error)
    const now = await read(lead.id)
    expect(now.assignedTo).toBe("Admin")
    expect(r.data).toEqual({ assignedTo: "Admin", version: version(now) })
    const logged = await db.select().from(s.auditLogs).where(eq(s.auditLogs.entityId, lead.id))
    expect(logged).toMatchObject([{ userId: admin.id, details: { before: { assignedTo: null }, after: { assignedTo: "Admin" } } }])
    expect((await assign(lead, r.data.version, "")).ok).toBe(true)
    expect((await read(lead.id)).assignedTo).toBeNull()
  })

  it("refuses a stranger, an old copy, a viewer, another organisation and an archived candidate", async () => {
    const lead = await add("Protected", { assignedTo: "Meera" })
    expect(await failure(assign(lead, version(lead), "Nobody Known"))).toMatch(/from your team/i)
    expect(await failure(assign(lead, addDays(today, -1) + "T00:00:00.000Z", "Admin"))).toMatch(/someone else changed/i)
    for (const user of [viewer, outsider]) {
      authState.currentUser = user
      await failure(assign(lead, version(lead), ""))
    }
    authState.currentUser = admin
    const gone = await add("Archived", { archivedAt: new Date(), archivedBy: admin.id, archiveReason: "test" })
    expect(await failure(assign(gone, version(gone), "Admin"))).toMatch(/archived/i)
    expect((await read(lead.id)).assignedTo).toBe("Meera")
  })
})

describe("setCandidateFollowUp", () => {
  it("plans and moves a follow-up, and refuses a past date, an old copy and a finished candidate", async () => {
    const lead = await add("Plan me")
    const r = await setCandidateFollowUp({ id: lead.id, version: version(lead), date: addDays(today, 1) })
    if (!r.ok) throw new Error(r.error)
    expect((await read(lead.id)).nextFollowUpDate).toBe(addDays(today, 1))
    expect(await failure(setCandidateFollowUp({ id: lead.id, version: version(lead), date: today }))).toMatch(/someone else changed/i)
    expect(await failure(setCandidateFollowUp({ id: lead.id, version: r.data.version, date: addDays(today, -1) }))).toMatch(/past/i)
    expect((await setCandidateFollowUp({ id: lead.id, version: r.data.version, date: today })).ok).toBe(true)
    const done = await add("Joined", { stageId: byCategory("won")[0].id })
    expect(await failure(setCandidateFollowUp({ id: done.id, version: version(done), date: today }))).toMatch(/nothing to follow up/i)
  })
})
