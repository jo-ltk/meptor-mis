/** "Undo share": a CV shared by mistake is taken back, with the stage it gave the candidate, and the history says so. */
import { PGlite } from "@electric-sql/pglite"
import { and, eq } from "drizzle-orm"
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

import { createSubmissionAction, undoShareAction, updateSubmissionAction } from "@/app/(app)/dashboard/recruitment-actions"
import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { today as todayFn } from "@/lib/dates"
import { candidateChoices, candidateRecruitment } from "@/lib/recruitment/service"
import { ensureTestUserWithOrg } from "./helpers/tenant-fixture"

const ORG = auth.user.activeOrganisationId
const today = todayFn()
let client: PGlite
let db: Db

const stageOf = async (key: string) =>
  (await db.select().from(s.stageDefinitions).where(and(eq(s.stageDefinitions.leadType, "candidate"), eq(s.stageDefinitions.key, key))))[0]
async function candidate(name: string, key?: string) {
  const stage = key
    ? await stageOf(key)
    : (await db.select().from(s.stageDefinitions).where(eq(s.stageDefinitions.leadType, "candidate")).orderBy(s.stageDefinitions.sortOrder))[0]
  const [row] = await db.insert(s.leads).values({ organisationId: ORG, leadType: "candidate", name, enquiryDate: today, stageId: stage.id }).returning()
  await db.insert(s.leadStageEvents).values({ organisationId: ORG, leadId: row.id, stageId: stage.id, eventSource: "confirmed", eventDate: today })
  return row
}
async function vacancy(title: string) {
  const [stage] = await db.select().from(s.stageDefinitions).where(eq(s.stageDefinitions.leadType, "employer")).limit(1)
  const [employer] = await db
    .insert(s.leads)
    .values({ organisationId: ORG, leadType: "employer", name: title + " Clinic", enquiryDate: today, stageId: stage.id })
    .returning()
  const [row] = await db.insert(s.vacancies).values({ organisationId: ORG, employerLeadId: employer.id, title, openedDate: today }).returning()
  return row
}
async function share(candidateLeadId: string, v: { id: string }) {
  const r = await createSubmissionAction({ candidateLeadId, vacancyId: v.id, sharedDate: today })
  if (!r.ok) throw new Error(r.error)
  return r.data.id
}
const row = async (id: string) => (await db.select().from(s.candidateSubmissions).where(eq(s.candidateSubmissions.id, id)))[0]
const undo = async (id: string) => undoShareAction({ id, version: (await row(id)).updatedAt.toISOString() })
const leadNow = async (id: string) => (await db.select().from(s.leads).where(eq(s.leads.id, id)))[0]
const eventStages = async (leadId: string) =>
  (await db.select({ stageId: s.leadStageEvents.stageId }).from(s.leadStageEvents).where(eq(s.leadStageEvents.leadId, leadId))).map((x) => x.stageId)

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

describe("undo share", () => {
  it("takes back the share and the stage it gave, keeps the proof, and offers the candidate again", async () => {
    const v = await vacancy("Staff Nurse")
    const asha = await candidate("Asha Verma")
    const id = await share(asha.id, v)
    const cvShared = await stageOf("cv_shared")
    expect((await leadNow(asha.id)).stageId).toBe(cvShared.id)

    expect(await undo(id)).toMatchObject({ ok: true })
    expect(await row(id)).toBeUndefined()
    const after = await leadNow(asha.id)
    expect(after.stageId).toBe(asha.stageId)
    expect(after.milestoneDates[cvShared.dateField!]).toBeUndefined()
    expect(await eventStages(asha.id)).toEqual([asha.stageId])
    expect(after.notes).toContain("Share undone: CV for Staff Nurse at Staff Nurse Clinic")
    const audits = await db.select().from(s.auditLogs).where(eq(s.auditLogs.entityId, id))
    expect(audits.map((x) => x.action).sort()).toEqual(["candidate_submission.create", "candidate_submission.undo"])
    const choices = await candidateChoices(db, ORG, { employerLeadId: v.employerLeadId, vacancyId: v.id, search: "Asha" })
    expect(choices.candidates.map((c) => c.id)).toContain(asha.id)
    expect((await candidateRecruitment(db, ORG, asha.id)).submissions).toEqual([])
    expect(await row(await share(asha.id, v))).toBeDefined()
  })

  it("keeps the stage while another job still has the CV, and gives it back with the last one", async () => {
    const [one, two] = [await vacancy("ICU Nurse"), await vacancy("Ward Nurse")]
    const ravi = await candidate("Ravi")
    const first = await share(ravi.id, one)
    const second = await share(ravi.id, two)
    expect(await undo(first)).toMatchObject({ ok: true })
    expect((await leadNow(ravi.id)).stageId).toBe((await stageOf("cv_shared")).id)
    expect(await undo(second)).toMatchObject({ ok: true })
    expect((await leadNow(ravi.id)).stageId).toBe(ravi.stageId)
    expect(await eventStages(ravi.id)).toEqual([ravi.stageId])
  })

  it("leaves a stage the share did not give", async () => {
    const v = await vacancy("Pharmacist")
    const meena = await candidate("Meena", "cv_shared")
    expect(await undo(await share(meena.id, v))).toMatchObject({ ok: true })
    expect((await leadNow(meena.id)).stageId).toBe(meena.stageId)
    expect(await eventStages(meena.id)).toEqual([meena.stageId])
  })

  it("is refused from an old copy, and once the CV has moved on", async () => {
    const v = await vacancy("Physio")
    const john = await candidate("John")
    const id = await share(john.id, v)
    const old = (await row(id)).updatedAt.toISOString()
    const moved = await updateSubmissionAction({ id, version: old, interviewStage: "interview_scheduled", outcome: "pending", interviewDate: today, notes: "" })
    expect(moved).toMatchObject({ ok: true })
    expect(await undoShareAction({ id, version: old })).toMatchObject({ ok: false, error: expect.stringContaining("changed by someone else") })
    expect(await undo(id)).toMatchObject({ ok: false, error: expect.stringContaining("CV shared") })
    expect(await row(id)).toBeDefined()
  })
})
