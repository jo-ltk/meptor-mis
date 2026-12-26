/** Recruitment saves, 2026-12-27: follow-up dates, a CV shared twice at once, the jobs panel and edits made from an old copy. */
import { readFileSync } from "node:fs"
import { PGlite } from "@electric-sql/pglite"
import { eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const auth = vi.hoisted(() => ({
  user: { id: "saves", name: "Asha", email: "saves@example.com", role: "admin", activeOrganisationId: "00000000-0000-4000-8000-000000000001" },
}))
vi.mock("server-only", () => ({}))
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: () => unknown) => fn }))
vi.mock("next/headers", () => ({ headers: async () => new Headers() }))
vi.mock("@/db/bootstrap", async (orig) => ({ ...(await orig<typeof import("@/db/bootstrap")>()), ensureDatabase: async () => {} }))
vi.mock("@/lib/session", () => {
  class PermissionError extends Error {}
  class SessionEndedError extends PermissionError {}
  return {
    PermissionError,
    SessionEndedError,
    getCurrentUser: async () => auth.user,
    getRequestUser: () => auth.user,
    withRequestUser: async (_u: unknown, fn: () => Promise<unknown>) => fn(),
    requirePermission: async () => auth.user,
    requireModule: async () => {},
    requireLeadTypeModule: async () => {},
  }
})

import { createSubmissionAction, saveVacancyAction, setVacancyStatusAction, updateSubmissionAction } from "@/app/(app)/dashboard/recruitment-actions"
import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { today as todayFn } from "@/lib/dates"
import { BusinessRuleError } from "@/lib/business-development/rules"
import * as service from "@/lib/recruitment/service"
import { candidateChoices, candidateRecruitment, PANEL_CHOICES } from "@/lib/recruitment/service"
import { ensureTestUserWithOrg } from "./helpers/tenant-fixture"

const ORG = auth.user.activeOrganisationId
const today = todayFn()
let client: PGlite
let db: Db

async function lead(leadType: "candidate" | "employer", name: string, patch: Partial<typeof s.leads.$inferInsert> = {}) {
  const [stage] = await db.select().from(s.stageDefinitions).where(eq(s.stageDefinitions.leadType, leadType)).limit(1)
  const [row] = await db
    .insert(s.leads)
    .values({ organisationId: ORG, leadType, name, enquiryDate: today, stageId: stage.id, ...patch })
    .returning()
  return row
}
async function share(candidateLeadId: string, employerLeadId: string) {
  const r = await createSubmissionAction({ candidateLeadId, employerLeadId, sharedDate: today })
  if (!r.ok) throw new Error(r.error)
  return r.data.id
}

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await ensureTestUserWithOrg(db, { id: "saves", name: "Asha", email: "saves@example.com", role: "admin" }, ORG)
}, 180_000)
afterAll(async () => {
  setDbForTests(undefined)
  await client?.close()
})

describe("what the jobs panel and the suggestions read", () => {
  it("is limited, says when there is more, and still finds an older candidate with the right position", async () => {
    const employer = await lead("employer", "Zed Clinic")
    const [vacancy] = await db
      .insert(s.vacancies)
      .values({ organisationId: ORG, employerLeadId: employer.id, title: "Radiographer", openedDate: today, requirements: "CT scan" })
      .returning()
    const old = await lead("candidate", "Old Match", { jobRole: "Radiographer", enquiryDate: "2020-01-01", extra: { Skills: "CT scan", Remark: "private" } })
    const choices = () => candidateChoices(db, ORG, { employerLeadId: employer.id, vacancyId: vacancy.id, search: "" })
    expect((await candidateRecruitment(db, ORG, old.id)).more).toBe(false)
    const before = (await choices()).candidates
    expect(before).toMatchObject([{ id: old.id, reasons: ["Role matches: radiographer", "Skills mentioned: scan"] }])

    const many = (leadType: "candidate" | "employer", stageId: number) =>
      Array.from({ length: PANEL_CHOICES + 1 }, (_, i) => ({ organisationId: ORG, leadType, name: `Many ${i}`, enquiryDate: today, stageId }))
    await db.insert(s.leads).values(many("candidate", old.stageId))
    await db.insert(s.leads).values(many("employer", employer.stageId))
    expect((await choices()).candidates).toEqual(before)
    const id = await share(old.id, employer.id)
    const panel = await candidateRecruitment(db, ORG, old.id)
    expect(panel.more).toBe(true)
    expect(panel.employers).toHaveLength(PANEL_CHOICES)
    // Beyond the limit by name, but the shared CV still names its employer.
    expect(panel.submissions).toMatchObject([{ id, employerName: "Zed Clinic" }])
    expect(panel.suggestions).toMatchObject([{ vacancyId: vacancy.id }])
  })
})

describe("a share whose panel cannot be read", () => {
  it("stays saved, and the answer says so without a panel", async () => {
    const candidate = await lead("candidate", "Chitra")
    const employer = await lead("employer", "Slow")
    const read = vi.spyOn(service, "candidateRecruitment").mockRejectedValue(new BusinessRuleError("too slow"))
    const r = await createSubmissionAction({ candidateLeadId: candidate.id, employerLeadId: employer.id, sharedDate: today, submissionKey: crypto.randomUUID() })
    read.mockRestore()
    expect(r).toMatchObject({ ok: true, data: { panel: null } })
    expect(await db.select().from(s.candidateSubmissions).where(eq(s.candidateSubmissions.candidateLeadId, candidate.id))).toHaveLength(1)
  })
})

const CHANGED = "This record was changed by someone else. Reload the page to see the latest version, then make your change again."

describe("a vacancy edited from an old copy", () => {
  it("is refused after a colleague's change, and the same save sent again is accepted", async () => {
    const employer = await lead("employer", "Two Editors")
    const values = { employerLeadId: employer.id, title: "Cook", positions: 2, location: "Kochi", status: "open", openedDate: today }
    const made = await saveVacancyAction(values)
    if (!made.ok) throw new Error(made.error)
    const edit = { ...values, id: made.data.id, version: made.data.updatedAt }
    const stored = async () => (await db.select().from(s.vacancies).where(eq(s.vacancies.id, made.data.id)))[0]
    await new Promise((r) => setTimeout(r, 5))

    const saved = await saveVacancyAction({ ...edit, positions: 5 })
    expect(saved).toMatchObject({ ok: true })
    expect(await saveVacancyAction({ ...edit, location: "Thrissur" })).toEqual({ ok: false, error: CHANGED })
    expect(await stored()).toMatchObject({ positions: 5, location: "Kochi" })
    // The answer was lost and the save is repeated: it finds its own values, and writes nothing.
    expect(await saveVacancyAction({ ...edit, positions: 5 })).toEqual(saved)

    await new Promise((r) => setTimeout(r, 5))
    const closed = await setVacancyStatusAction({ id: edit.id, status: "closed" })
    if (!closed.ok) throw new Error(closed.error)
    expect(await saveVacancyAction({ ...edit, version: closed.data.updatedAt, positions: 6 })).toMatchObject({ ok: true })
    // Without a version (an old page) it saves as before.
    expect(await saveVacancyAction({ ...values, id: edit.id, positions: 7 })).toMatchObject({ ok: true })
    expect(await stored()).toMatchObject({ positions: 7 })
  })
})

describe("a shared CV updated from an old copy", () => {
  it("is refused after a colleague's change, and the same update sent again is accepted", async () => {
    const candidate = await lead("candidate", "Devi")
    const id = await share(candidate.id, (await lead("employer", "Two Updates")).id)
    const stored = async () => (await db.select().from(s.candidateSubmissions).where(eq(s.candidateSubmissions.id, id)))[0]
    const old = { id, version: (await stored()).updatedAt.toISOString(), interviewStage: "cv_shared", outcome: "pending" }
    await new Promise((r) => setTimeout(r, 5))
    const interview = { ...old, interviewStage: "interview_scheduled", interviewDate: today, notes: "At 10" }
    expect(await updateSubmissionAction(interview)).toMatchObject({ ok: true })
    expect(await updateSubmissionAction({ ...old, notes: "Call back" })).toEqual({ ok: false, error: CHANGED })
    const now = await stored()
    expect(now).toMatchObject({ interviewStage: "interview_scheduled", interviewDate: today, notes: "At 10" })
    expect(await updateSubmissionAction(interview)).toMatchObject({ ok: true })
    expect(await stored()).toEqual(now)
    expect(await updateSubmissionAction({ ...interview, version: now.updatedAt.toISOString(), notes: "At 11" })).toMatchObject({ ok: true })
  })
})

describe("the same CV shared twice at once", () => {
  it("is one share: the second person is told it was already shared", async () => {
    const candidate = await lead("candidate", "Binu")
    const employer = await lead("employer", "Both")
    const one = { candidateLeadId: candidate.id, employerLeadId: employer.id, sharedDate: today }
    const answers = await Promise.all([createSubmissionAction(one), createSubmissionAction(one)])
    expect(answers.filter((r) => r.ok)).toHaveLength(1)
    expect(answers.find((r) => !r.ok)).toMatchObject({ error: expect.stringContaining("already shared") })
    expect(await db.select().from(s.candidateSubmissions).where(eq(s.candidateSubmissions.candidateLeadId, candidate.id))).toHaveLength(1)
    // PGlite runs one transaction at a time, so the lock itself is checked in the code: taken before the share is looked for.
    const create = readFileSync("src/lib/recruitment/service.ts", "utf8").split("export async function createSubmission(")[1]
    expect(create.indexOf("lockContacts(db, [`cv-share:")).toBeGreaterThan(0)
    expect(create.indexOf("lockContacts(db, [`cv-share:")).toBeLessThan(create.indexOf("const [existing]"))
  })
})

describe("the next follow-up of a candidate with more than one job", () => {
  it("stays while another job is shortlisted, and goes when none is left", async () => {
    const candidate = await lead("candidate", "Anu", { nextFollowUpDate: today })
    const first = await share(candidate.id, (await lead("employer", "One")).id)
    const second = await share(candidate.id, (await lead("employer", "Two")).id)
    const followUp = async () => (await db.select().from(s.leads).where(eq(s.leads.id, candidate.id)))[0].nextFollowUpDate
    const move = (id: string, outcome: string) => updateSubmissionAction({ id, interviewStage: "cv_shared", outcome })
    expect(await move(first, "shortlisted")).toMatchObject({ ok: true })
    expect(await move(second, "rejected")).toMatchObject({ ok: true })
    expect(await followUp()).toBe(today)
    expect(await move(first, "rejected")).toMatchObject({ ok: true })
    expect(await followUp()).toBeNull()
  })
})
