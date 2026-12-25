/** The Employers page: URL, list query, notes and history, quick actions, connecting candidates, and adding an employer with its first vacancy. */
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
    requireModule: async () => {},
  }
})
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (fn: unknown) => fn }))
vi.mock("next/navigation", () => ({ redirect: vi.fn(), notFound: vi.fn() }))
vi.mock("server-only", () => ({}))

import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { createRecruitmentLeadAction } from "@/app/(app)/dashboard/candidate-actions"
import { changeLeadFollowUp, changeLeadStage } from "@/app/(app)/dashboard/leads/lead-changes-actions"
import { updateRecruitmentLead } from "@/app/(app)/dashboard/leads-actions"
import { createSubmissionAction, findCandidatesAction, readVacancyAction } from "@/app/(app)/dashboard/recruitment-actions"
import { addDays, today as todayFn } from "@/lib/dates"
import { EMPLOYER_PAGE_SIZE, employerList, employerSuggestions } from "@/lib/recruitment/employer-list"
import {
  addConversation,
  employerHistory,
  employerQuery,
  hiringSummary,
  industryOf,
  readNotes,
  UNASSIGNED,
  withIndustry,
} from "@/lib/recruitment/employer-view"
import { ensureTestOrganisation, ensureTestUserWithOrg, TEST_ORG_ID } from "./helpers/tenant-fixture"

const ORG_B = "00000000-0000-0000-0000-0000000000b2"
const admin: TestUser = { id: "emp-admin", name: "Admin", email: "emp-admin@test.local", role: "admin", activeOrganisationId: TEST_ORG_ID }
const viewer: TestUser = { ...admin, id: "emp-viewer", email: "emp-viewer@test.local", role: "viewer" }
const outsider: TestUser = { ...admin, id: "emp-out", email: "emp-out@test.local", activeOrganisationId: ORG_B }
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
      leadType: "employer",
      name,
      enquiryDate: today,
      platform: "other",
      stageId: byCategory("open")[0].id,
      ...extra,
    } as typeof s.leads.$inferInsert)
    .returning()
  return row
}
const list = (extra: Partial<Parameters<typeof employerList>[1]> = {}) =>
  employerList(db, { organisationId: TEST_ORG_ID, isDemo: false, today, overdueIncludesOnHold: false, ...extra })
const names = async (extra: Parameters<typeof list>[0] = {}) => (await list(extra)).rows.map((r) => r.name)
const read = async (id: string) => (await db.select().from(s.leads).where(eq(s.leads.id, id)))[0]
const version = (row: { updatedAt: Date }) => row.updatedAt.toISOString()
const changeEmployerStage = (x: Omit<Parameters<typeof changeLeadStage>[0], "type">) => changeLeadStage({ type: "employer", ...x })
const saveEmployerFollowUp = (x: Omit<Parameters<typeof changeLeadFollowUp>[0], "type">) => changeLeadFollowUp({ type: "employer", ...x })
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
  await ensureTestOrganisation(db, [], { id: ORG_B, name: "Org B", slug: "org-b-emp" })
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
          ["Proposal", 3, "open", "proposal_date"],
          ["Placed", 4, "won", null],
          ["Rejected", null, "lost", null],
        ] as const
      ).map(([label, rank, category, dateField], i) => ({
        organisationId,
        leadType: "employer" as const,
        key: `empl_${label.toLowerCase()}`,
        label,
        rank,
        category,
        dateField,
        sortOrder: 100 + i,
      })),
    )
  await db.insert(s.stageDefinitions).values({
    organisationId: TEST_ORG_ID,
    leadType: "candidate",
    key: "empl_candidate_new",
    label: "New",
    rank: 1,
    category: "open",
    sortOrder: 100,
  })
  await db.insert(s.leadSources).values({ organisationId: TEST_ORG_ID, name: "Employer test source", platform: "other" })
  const all = await db.select().from(s.stageDefinitions).where(eq(s.stageDefinitions.leadType, "employer"))
  stages = all.filter((x) => x.organisationId === TEST_ORG_ID && x.key.startsWith("empl_"))
  stagesB = all.filter((x) => x.organisationId === ORG_B && x.key.startsWith("empl_"))
}, 180_000)
afterAll(async () => {
  setDbForTests(undefined)
  await client?.close()
})
beforeEach(async () => {
  authState.currentUser = admin
  await db.delete(s.candidateSubmissions)
  await db.delete(s.vacancies)
  await db.delete(s.leads)
})

const vacancy = async (lead: { id: string }, title: string, extra: Partial<typeof s.vacancies.$inferInsert> = {}) =>
  (
    await db
      .insert(s.vacancies)
      .values({ organisationId: TEST_ORG_ID, employerLeadId: lead.id, title, positions: 1, openedDate: today, ...extra })
      .returning()
  )[0]
const candidateStage = async () =>
  (
    await db
      .select()
      .from(s.stageDefinitions)
      .where(and(eq(s.stageDefinitions.leadType, "candidate"), eq(s.stageDefinitions.organisationId, TEST_ORG_ID)))
  ).filter((x) => x.category === "open")[0]
const candidate = async (name: string, extra: NewLead = {}) =>
  add(name, { leadType: "candidate", stageId: (await candidateStage()).id, ...extra })

describe("employer-view", () => {
  const q = (o: Record<string, string>) => employerQuery((k) => o[k])
  it("shows everyone, newest first, by default and for unknown values", () => {
    const plain = { search: "", view: "all", stageId: null, owner: "", sort: "newest" }
    expect(q({})).toEqual(plain)
    expect(q({ view: "x", stage: "1 OR 1=1", sort: "y" })).toEqual(plain)
    expect(q({ view: "closed", stage: "3" })).toMatchObject({ view: "all", stageId: 3 })
    expect(q({ view: "hiring", stage: "3" })).toMatchObject({ view: "hiring", stageId: 3 })
  })
  it("says what an employer is hiring for", () => {
    const row = { openVacancies: 0, openPositions: 0, topVacancy: null, positionsRequired: null }
    expect(hiringSummary(row)).toBeNull()
    expect(hiringSummary({ ...row, positionsRequired: 1 })).toBe("1 position needed")
    expect(hiringSummary({ openVacancies: 3, openPositions: 7, topVacancy: "Nurse", positionsRequired: 9 })).toBe(
      "Nurse +2 more · 7 positions",
    )
  })
  it("keeps the industry under the name an import gave it", () => {
    expect(industryOf({ " INDUSTRY ": " Health " })).toBe("Health")
    expect(withIndustry({ INDUSTRY: "Health", City: "Kochi" }, "Retail")).toEqual({ INDUSTRY: "Retail", City: "Kochi" })
    expect(withIndustry({ Industry: "Health", City: "Kochi" }, " ")).toEqual({ City: "Kochi" })
  })
  it("adds conversations above older notes and reads both back", () => {
    const once = addConversation("Prefers e-mail\n[not a date] keep", {
      date: "2026-12-01",
      by: "Asha [HR]",
      text: "Called\nWants 3 profiles",
    })
    const twice = addConversation(once, { date: "2026-12-05", by: "Ravi", text: "Sent profiles" })
    expect(readNotes(twice)).toEqual({
      conversations: [
        { date: "2026-12-05", by: "Ravi", text: "Sent profiles" },
        { date: "2026-12-01", by: "Asha HR", text: "Called Wants 3 profiles" },
      ],
      rest: "Prefers e-mail\n[not a date] keep",
    })
    expect(readNotes(null)).toEqual({ conversations: [], rest: "" })
  })
  it("puts everything that happened in one list, newest first", () => {
    const items = employerHistory({
      notes: "[2026-12-05 · Ravi] Sent profiles",
      stages: [
        { date: "2026-12-01", title: "New" },
        { date: "2026-12-01", title: "Contacted" },
        { date: null, title: "Unknown" },
      ],
      vacancies: [{ title: "Nurse", positions: 2, openedDate: "2026-12-02", closedDate: "2026-12-09" }],
      submissions: [{ candidateName: "Priya", vacancyTitle: "Nurse", sharedDate: "2026-12-06", outcome: "Shared" }],
    })
    expect(items.map((x) => x.title)).toEqual([
      "Vacancy closed: Nurse",
      "CV shared: Priya",
      "Sent profiles",
      "Vacancy opened: Nurse",
      "Contacted",
      "New",
    ])
  })
})

describe("employerList", () => {
  it("finds an employer by company, contact, phone, industry, open role and stage", async () => {
    const a = await add("Acme Hospitals", {
      contactPerson: "Anita Rao",
      phone: "+91 98470-12345",
      email: "anita@acme.test",
      location: "Kochi",
      extra: { INDUSTRY: "Healthcare" },
    })
    const b = await add("Blue Line", { phone: "9000000000" })
    await vacancy(a, "Staff nurse")
    await vacancy(b, "Closed nurse role", { status: "closed", closedDate: today })
    for (const search of ["acme", "ANITA", "4701", "+91 98470 12345", "anita@acme", "kochi", "healthc", "nurse"])
      expect(await names({ search }), search).toEqual(["Acme Hospitals"])
    expect(await names({ search: byCategory("open")[0].label })).toHaveLength(2)
    expect(await names({ search: "%" })).toEqual([])
  })

  it("splits employers into views, counts them and shows what they are hiring for", async () => {
    const late = await add("Late", { nextFollowUpDate: addDays(today, -2), positionsRequired: 9 })
    await add("Today", { nextFollowUpDate: today })
    await add("Later", { nextFollowUpDate: addDays(today, 5) })
    await add("Placed", { stageId: byCategory("won")[0].id, nextFollowUpDate: addDays(today, -9) })
    await add("Out", { stageId: byCategory("lost")[0].id })
    await vacancy(late, "Driver", { positions: 2, openedDate: addDays(today, -3) })
    await vacancy(late, "Nurse", { positions: 3 })
    await vacancy(late, "Old role", { positions: 4, status: "closed", closedDate: today })
    const all = await list()
    expect(all.counts).toEqual({ all: 5, due: 2, hiring: 1, active: 3, placed: 1, closed: 1 })
    expect(all.rows.find((r) => r.name === "Late")).toMatchObject({
      openVacancies: 2,
      openPositions: 5,
      topVacancy: "Nurse",
      positionsRequired: 9,
    })
    expect(all.rows.find((r) => r.name === "Placed")?.nextFollowUp).toBeNull()
    expect(await names({ view: "due", sort: "followup" })).toEqual(["Late", "Today"])
    expect(await names({ view: "hiring" })).toEqual(["Late"])
    expect(await names({ view: "placed" })).toEqual(["Placed"])
    expect(await names({ view: "closed" })).toEqual(["Out"])
  })

  it("filters by stage, person and period", async () => {
    await add("A", { assignedTo: "Meera" })
    await add("B", { assignedTo: " ", enquiryDate: addDays(today, -40) })
    await add("C", { stageId: byCategory("lost")[0].id })
    expect(await names({ owner: "Meera" })).toEqual(["A"])
    expect((await names({ owner: UNASSIGNED })).sort()).toEqual(["B", "C"])
    expect(await names({ stageId: byCategory("lost")[0].id })).toEqual(["C"])
    expect(await names({ period: { from: addDays(today, -50), to: addDays(today, -30) } })).toEqual(["B"])
  })

  it("pages forward and back without repeating or losing anyone", async () => {
    const n = EMPLOYER_PAGE_SIZE + 7
    for (let i = 0; i < n; i++) await add(`P${String(i).padStart(3, "0")}`)
    for (const sort of ["newest", "name", "followup"] as const) {
      const one = await list({ sort })
      const two = await list({ sort, cursor: one.nextCursor })
      expect([one.total, one.rows.length, one.offset, two.rows.length, two.offset]).toEqual([
        n,
        EMPLOYER_PAGE_SIZE,
        0,
        7,
        EMPLOYER_PAGE_SIZE,
      ])
      expect(new Set([...one.rows, ...two.rows].map((r) => r.id)).size).toBe(n)
      expect(two.nextCursor).toBeNull()
      expect((await list({ sort, cursor: two.prevCursor })).rows.map((r) => r.id)).toEqual(one.rows.map((r) => r.id))
    }
  }, 60_000)

  it("keeps other organisations, demo data, candidates and archived records out", async () => {
    await add("Mine", { extra: { Industry: "Retail" }, assignedTo: "Meera" })
    await add("Theirs", { organisationId: ORG_B, stageId: byCategory("open", stagesB)[0].id, extra: { Industry: "Secret" } })
    await add("Demo", { isDemo: true })
    await candidate("Mine too")
    await add("Gone mine", { archivedAt: new Date(), archivedBy: admin.id, archiveReason: "test" })
    const r = await list()
    expect(r.rows.map((x) => x.name)).toEqual(["Mine"])
    expect(r.counts.all).toBe(1)
    expect((await list({ search: "mine" })).archived.map((x) => x.name)).toEqual(["Gone mine"])
    expect(await employerSuggestions(db, { organisationId: TEST_ORG_ID, isDemo: false })).toEqual({
      industries: ["Retail"],
      owners: ["Meera"],
    })
  })
})

describe("changeEmployerStage", () => {
  const input = (lead: { id: string; updatedAt: Date }, stageId: number, extra = {}) => ({
    id: lead.id,
    version: version(lead),
    stageId,
    date: today,
    reason: "",
    ...extra,
  })

  it("moves the employer, records the history and the stage's own date", async () => {
    const lead = await add("Move me", { enquiryDate: addDays(today, -3) })
    const to = byCategory("open").find((x) => x.dateField === "proposal_date")!
    const r = await changeEmployerStage(input(lead, to.id))
    if (!r.ok) throw new Error(r.error)
    const now = await read(lead.id)
    expect(now).toMatchObject({ stageId: to.id, milestoneDates: { proposal_date: today } })
    expect(r.data).toMatchObject({ stage: to.label, version: version(now) })
    const events = await db
      .select()
      .from(s.leadStageEvents)
      .where(and(eq(s.leadStageEvents.leadId, lead.id), eq(s.leadStageEvents.stageId, to.id)))
    expect(events).toMatchObject([{ eventDate: today, eventSource: "confirmed" }])
    expect(await failure(changeEmployerStage(input(lead, byCategory("open")[0].id)))).toMatch(/someone else changed/i)
  })

  it("a closed employer keeps the reason and has no follow-up", async () => {
    const lead = await add("Close me", { nextFollowUpDate: addDays(today, 2) })
    expect((await changeEmployerStage(input(lead, byCategory("lost")[0].id, { reason: "Hired elsewhere" }))).ok).toBe(true)
    expect(await read(lead.id)).toMatchObject({ nextFollowUpDate: null, nonConversionReason: "Hired elsewhere" })
  })

  it("refuses the same stage, wrong dates, another organisation, a viewer and an archived employer", async () => {
    const lead = await add("Stay")
    const other = byCategory("open")[1].id
    await failure(changeEmployerStage(input(lead, lead.stageId)))
    await failure(changeEmployerStage(input(lead, other, { date: addDays(today, 1) })))
    await failure(changeEmployerStage(input(lead, other, { date: addDays(today, -1) })))
    await failure(changeEmployerStage(input(lead, stagesB[0].id)))
    authState.currentUser = viewer
    await failure(changeEmployerStage(input(lead, other)))
    await failure(saveEmployerFollowUp({ id: lead.id, version: version(lead), done: false, note: "x", nextDate: "" }))
    // A viewer may read who fits, never fill in a form.
    expect((await findCandidatesAction({ employerLeadId: lead.id, vacancyId: "", search: "" })).ok).toBe(true)
    await expect(readVacancyAction("Need 2 nurses")).rejects.toThrow()
    authState.currentUser = outsider
    await failure(changeEmployerStage(input(lead, byCategory("open", stagesB)[1].id)))
    await failure(saveEmployerFollowUp({ id: lead.id, version: version(lead), done: false, note: "x", nextDate: "" }))
    await failure(findCandidatesAction({ employerLeadId: lead.id, vacancyId: "", search: "" }))
    authState.currentUser = admin
    const gone = await add("Archived", { archivedAt: new Date(), archivedBy: admin.id, archiveReason: "test" })
    expect(await failure(changeEmployerStage(input(gone, other)))).toMatch(/archived/i)
    expect((await read(lead.id)).updatedAt).toEqual(lead.updatedAt)
  })
})

describe("saveEmployerFollowUp", () => {
  const audits = async (id: string) => (await db.select().from(s.auditLogs).where(eq(s.auditLogs.entityId, id))).map((x) => x.action)
  it("plans, moves with a note, then completes and plans the next one", async () => {
    const lead = await add("Talk", { notes: "Old note" })
    let v = version(lead)
    const save = async (x: { done: boolean; note: string; nextDate: string }) => {
      const r = await saveEmployerFollowUp({ id: lead.id, version: v, ...x })
      if (!r.ok) throw new Error(r.error)
      v = r.data.version
      return read(lead.id)
    }
    expect((await save({ done: false, note: "", nextDate: today })).nextFollowUpDate).toBe(today)
    const moved = await save({ done: false, note: "No answer", nextDate: addDays(today, 1) })
    expect(moved).toMatchObject({
      nextFollowUpDate: addDays(today, 1),
      lastContactedDate: today,
      notes: `[${today} · Admin] No answer\nOld note`,
    })
    expect(await audits(lead.id)).not.toContain("lead.follow_up.complete")
    expect((await save({ done: true, note: "", nextDate: addDays(today, 7) })).nextFollowUpDate).toBe(addDays(today, 7))
    expect(await audits(lead.id)).toContain("lead.follow_up.complete")
    expect((await save({ done: true, note: "All good", nextDate: "" })).nextFollowUpDate).toBeNull()
  })
  it("refuses nothing to save, the past, an old copy, full notes and a follow-up for a finished employer", async () => {
    const lead = await add("Refuse")
    const base = { id: lead.id, version: version(lead), done: false, note: "", nextDate: "" }
    await failure(saveEmployerFollowUp(base))
    expect(await failure(saveEmployerFollowUp({ ...base, nextDate: addDays(today, -1) }))).toMatch(/past/i)
    expect(await failure(saveEmployerFollowUp({ ...base, done: true }))).toMatch(/already completed/i)
    expect((await saveEmployerFollowUp({ ...base, note: "Hi" })).ok).toBe(true)
    expect(await failure(saveEmployerFollowUp({ ...base, note: "Again" }))).toMatch(/someone else changed/i)
    const full = await add("Full", { notes: "x".repeat(3990) })
    expect(await failure(saveEmployerFollowUp({ ...base, id: full.id, version: version(full), note: "One more" }))).toMatch(
      /notes .* are full/i,
    )
    const won = await add("Won", { stageId: byCategory("won")[0].id })
    expect(await failure(saveEmployerFollowUp({ ...base, id: won.id, version: version(won), nextDate: today }))).toMatch(
      /nothing to follow up/i,
    )
    expect((await saveEmployerFollowUp({ ...base, id: won.id, version: version(won), note: "Thanked them" })).ok).toBe(true)
  })
})

describe("connecting a candidate", () => {
  it("offers candidates, finds them by name and leaves out those already connected", async () => {
    const employer = await add("Acme", { location: "Kochi" })
    const nurse = await vacancy(employer, "Staff nurse", { location: "Kochi" })
    const priya = await candidate("Priya", { jobRole: "Staff nurse", location: "Kochi" })
    await candidate("Dan", { jobRole: "Driver" })
    await candidate("Demo", { jobRole: "Staff nurse", isDemo: true })
    const find = async (vacancyId: string, search = "") => {
      const r = await findCandidatesAction({ employerLeadId: employer.id, vacancyId, search })
      if (!r.ok) throw new Error(r.error)
      return r.data.candidates.map((c) => c.name)
    }
    expect(await find(nurse.id)).toEqual(["Priya"])
    expect((await find("")).sort()).toEqual(["Dan", "Priya"])
    expect(await find(nurse.id, "dan")).toEqual(["Dan"])
    const made = await createSubmissionAction({
      candidateLeadId: priya.id,
      employerLeadId: employer.id,
      vacancyId: nurse.id,
      sharedDate: today,
      submissionKey: crypto.randomUUID(),
    })
    expect(made.ok).toBe(true)
    expect(await find(nurse.id)).not.toContain("Priya")
    const other = await add("Other")
    await failure(findCandidatesAction({ employerLeadId: other.id, vacancyId: nurse.id, search: "" }))
  })
})

describe("adding and editing an employer", () => {
  const form = async (o: Record<string, string>) => {
    const [source] = await db.select().from(s.leadSources).where(eq(s.leadSources.organisationId, TEST_ORG_ID))
    const f = new FormData()
    const all = {
      leadType: "employer",
      name: "New Co",
      enquiryDate: today,
      sourceId: String(source.id),
      stageId: String(byCategory("open")[0].id),
      submissionKey: crypto.randomUUID(),
      ...o,
    }
    for (const [k, v] of Object.entries(all)) f.set(k, v)
    return f
  }
  it("saves the industry and the first role as an open vacancy, together", async () => {
    await createRecruitmentLeadAction(
      await form({
        industry: " Healthcare ",
        vacancyTitle: "Staff nurse",
        vacancyRequirements: "2 years",
        positionsRequired: "4",
        location: "Kochi",
      }),
    )
    const [row] = (await list()).rows
    expect(row).toMatchObject({ name: "New Co", industry: "Healthcare", topVacancy: "Staff nurse", openPositions: 4 })
    expect(await db.select().from(s.vacancies)).toMatchObject([
      { employerLeadId: row.id, location: "Kochi", requirements: "2 years", status: "open", openedDate: today },
    ])
  })
  it("saves an employer without a role, and no vacancy", async () => {
    await createRecruitmentLeadAction(await form({}))
    expect((await list()).rows).toMatchObject([{ name: "New Co", openVacancies: 0, industry: null }])
  })
  it("saves nothing when the role is not valid", async () => {
    const r = await createRecruitmentLeadAction(await form({ vacancyTitle: "x".repeat(400) }))
    expect(r).toMatchObject({ fields: { vacancyTitle: expect.any(String) } })
    expect((await list()).total).toBe(0)
  })
  it("editing changes the industry only when the form has the field, and keeps the other imported columns", async () => {
    const lead = await add("Edit me", { extra: { INDUSTRY: "Health", City: "Kochi" } })
    const edit = async (o: Record<string, string>) => {
      const now = await read(lead.id)
      const f = await form({ id: lead.id, version: version(now), name: "Edit me", ...o })
      const r = await updateRecruitmentLead(f)
      if (!r.ok) throw new Error(r.error)
      return (await read(lead.id)).extra
    }
    expect(await edit({})).toEqual({ INDUSTRY: "Health", City: "Kochi" })
    expect(await edit({ industry: "Retail" })).toEqual({ INDUSTRY: "Retail", City: "Kochi" })
    expect(await edit({ industry: "" })).toEqual({ City: "Kochi" })
  })
})
