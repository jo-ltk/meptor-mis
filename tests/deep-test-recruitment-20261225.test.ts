/** Deep test 2026-12-25, recruitment: N3 board and record agree, N4 a second vacancy for one job, N6 ad spend above 0, N8 jumps to Joined. */
import { PGlite } from "@electric-sql/pglite"
import { and, eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const auth = vi.hoisted(() => ({
  user: { id: "deep", name: "Asha", email: "deep@example.com", role: "admin", activeOrganisationId: "00000000-0000-4000-8000-000000000001" },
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

import { saveAdSpend, saveAdsReport } from "@/app/(app)/dashboard/ad-spend-actions"
import { createCandidateAction, createRecruitmentLeadAction } from "@/app/(app)/dashboard/candidate-actions"
import { updateRecruitmentLead } from "@/app/(app)/dashboard/leads-actions"
import { changeLeadStage } from "@/app/(app)/dashboard/leads/lead-changes-actions"
import {
  createSubmissionAction,
  saveVacancyAction,
  setVacancyStatusAction,
  updateSubmissionAction,
} from "@/app/(app)/dashboard/recruitment-actions"
import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import * as spend from "@/lib/ads/spend-changes"
import { today as todayFn } from "@/lib/dates"
import * as team from "@/lib/recruitment/team"
import { candidateRecruitment, vacanciesPageData } from "@/lib/recruitment/service"
import { candidateStep, progressAt, STEP_AFTER, stepCounts, type CandidateStep } from "@/lib/recruitment/vacancy-view"
import { ensureTestUserWithOrg } from "./helpers/tenant-fixture"

const ORG = auth.user.activeOrganisationId
const today = todayFn()
let client: PGlite
let db: Db
let stages: (typeof s.stageDefinitions.$inferSelect)[] = []
let source: typeof s.leadSources.$inferSelect
const stage = (key: string, leadType = "candidate") => stages.find((x) => x.leadType === leadType && x.key === key)!

async function lead(leadType: "candidate" | "employer", name: string, key = "new_enquiry") {
  const [row] = await db
    .insert(s.leads)
    .values({ organisationId: ORG, leadType, name, enquiryDate: today, sourceRaw: source.name, sourceId: source.id, platform: source.platform, stageId: stage(key, leadType).id })
    .returning()
  return row
}
const read = async (id: string) => (await db.select().from(s.leads).where(eq(s.leads.id, id)))[0]
const stageOf = async (id: string) => stageKey(await read(id))
const stageKey = (row: { stageId: number }) => stages.find((x) => x.id === row.stageId)?.key
type Answer = { ok: boolean; error?: string; fields?: Record<string, string> }

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await ensureTestUserWithOrg(db, { id: "deep", name: "Asha", email: "deep@example.com", role: "admin" }, ORG)
  stages = await db.select().from(s.stageDefinitions).where(eq(s.stageDefinitions.organisationId, ORG))
  ;[source] = await db.select().from(s.leadSources).where(eq(s.leadSources.organisationId, ORG)).limit(1)
}, 180_000)
afterAll(async () => {
  setDbForTests(undefined)
  await client?.close()
})

async function share(name: string) {
  const [candidate, employer] = [await lead("candidate", name), await lead("employer", `${name} employer`)]
  const r = await createSubmissionAction({ candidateLeadId: candidate.id, employerLeadId: employer.id, sharedDate: today })
  if (!r.ok) throw new Error(r.error)
  const now = async () => (await db.select().from(s.candidateSubmissions).where(eq(s.candidateSubmissions.id, r.data.id)))[0]
  const move = async (to: CandidateStep, confirmed = false) => {
    const { interviewStage, outcome, interviewDate } = { ...(await now()), ...progressAt(await now(), to) }
    return updateSubmissionAction({ id: r.data.id, interviewStage, outcome, interviewDate: interviewDate ?? "", notes: "", confirmed })
  }
  return { candidate, now, move }
}

describe("N3 a candidate moved forward and back on the board", () => {
  it("has the same step on the board and on their own record after every move", async () => {
    const { candidate, now, move } = await share("Back And Forth")
    const KEY = { shared: "cv_shared", interview: "interview", selected: "selected", joined: "joined" } as const
    for (const to of ["interview", "shared", "interview", "selected", "interview", "selected", "joined", "selected", "shared"] as const) {
      expect(await move(to, true), to).toMatchObject({ ok: true })
      expect(candidateStep(await now()), to).toBe(to)
      expect(await stageOf(candidate.id), to).toBe(KEY[to])
    }
  })

  it("a CV that is only being screened does not make the candidate reach the interview", async () => {
    const { candidate, now } = await share("Screened")
    const r = await updateSubmissionAction({ id: (await now()).id, interviewStage: "screening", outcome: "pending" })
    expect(r).toMatchObject({ ok: true })
    expect(await stageOf(candidate.id)).toBe("cv_shared")
  })

  it("never takes back what another employer's CV reached, or a stage chosen by hand", async () => {
    const { candidate, move } = await share("Two Jobs")
    const other = await lead("employer", "Second Hospital")
    const second = await createSubmissionAction({ candidateLeadId: candidate.id, employerLeadId: other.id, sharedDate: today })
    if (!second.ok) throw new Error(second.error)
    await updateSubmissionAction({ id: second.data.id, interviewStage: "interviewed", outcome: "pending" })
    await move("interview")
    await move("shared")
    expect(await stageOf(candidate.id)).toBe("interview")
    await db.update(s.leads).set({ stageId: stage("on_hold").id }).where(eq(s.leads.id, candidate.id))
    await move("interview")
    await move("shared")
    expect(await stageOf(candidate.id)).toBe("on_hold")
  })
})

describe("N4 a second open vacancy for the same job", () => {
  const job = (employerLeadId: string, title: string, extra: object = {}) => ({ employerLeadId, title, positions: 2, status: "open", openedDate: today, ...extra })
  const open = (employerLeadId: string) =>
    db.select().from(s.vacancies).where(and(eq(s.vacancies.employerLeadId, employerLeadId), eq(s.vacancies.status, "open")))

  it("is asked about after the employer form already made one, and saved only when confirmed", async () => {
    const form = new FormData()
    const values = { leadType: "employer", name: "Role Hospital", enquiryDate: today, sourceId: source.id, stageId: stage("new_enquiry", "employer").id, positionsRequired: 3, vacancyTitle: "Staff nurse" }
    for (const [k, v] of Object.entries(values)) form.set(k, String(v))
    expect((await createRecruitmentLeadAction(form))?.redirectTo).toBeTruthy()
    const [employer] = await db.select().from(s.leads).where(eq(s.leads.name, "Role Hospital"))
    expect(await open(employer.id)).toMatchObject([{ title: "Staff nurse", positions: 3 }])

    const submissionKey = crypto.randomUUID()
    const refused = (await saveVacancyAction(job(employer.id, " Staff  Nurses", { submissionKey }))) as Answer
    expect(refused).toMatchObject({ ok: false, fields: { confirmDuplicate: expect.stringContaining("Staff nurse") } })
    expect(await open(employer.id)).toHaveLength(1)
    const sent = job(employer.id, "Staff Nurses", { submissionKey, confirmDuplicate: true })
    expect(await saveVacancyAction(sent)).toMatchObject({ ok: true })
    // The same form sent again finds its own vacancy, with or without the answer.
    expect(await saveVacancyAction({ ...sent, confirmDuplicate: false })).toMatchObject({ ok: true })
    expect(await open(employer.id)).toHaveLength(2)
  })

  it("another job, another employer, a closed one and an edit that changes neither are not held up; rename and reopen are", async () => {
    const [a, b] = [await lead("employer", "A Hospital"), await lead("employer", "B Hospital")]
    const save = async (input: object) => {
      const r = await saveVacancyAction(input)
      if (!r.ok) throw new Error(r.error)
      return r.data.id
    }
    await save(job(a.id, "Driver"))
    await save(job(b.id, "Driver"))
    await save(job(a.id, "Driver", { status: "closed" }))
    const cook = await save(job(a.id, "Cook"))
    await save({ ...job(a.id, "Cook"), id: cook, positions: 5 })
    expect(await saveVacancyAction({ ...job(a.id, "driver"), id: cook })).toMatchObject({ ok: false, fields: { confirmDuplicate: expect.any(String) } })
    const [closed] = await db.select().from(s.vacancies).where(and(eq(s.vacancies.employerLeadId, a.id), eq(s.vacancies.status, "closed")))
    const reopen = { id: closed.id, status: "open" }
    expect(await setVacancyStatusAction(reopen)).toMatchObject({ ok: false, fields: { confirmDuplicate: expect.any(String) } })
    expect(await setVacancyStatusAction({ ...reopen, confirmDuplicate: true })).toMatchObject({ ok: true })
  })
})

describe("N6 ad spend has to be above 0", () => {
  it.each([-100, 0])("%s is refused by the form and by both ways to save", async (amount) => {
    const ui = { save: vi.fn(async () => ({ ok: true as const })), invalid: vi.fn(), failed: vi.fn(), saved: vi.fn(), close: vi.fn() }
    expect(await spend.submitSpend({ month: "2026-12", amount: String(amount), notes: "" }, ui)).toBe(false)
    expect(ui.save).not.toHaveBeenCalled()
    expect(spend.spendProblem(String(amount))).toMatch(/above 0/)
    const month = { periodStart: "2026-12-01", amount }
    expect(await saveAdSpend({ platform: "meta", ...month })).toMatchObject({ ok: false, error: expect.stringMatching(/above 0/) })
    expect(await saveAdsReport({ platform: "meta", months: [month] })).toMatchObject({ ok: false, error: expect.stringMatching(/above 0/) })
    expect(await db.select().from(s.adSpend)).toHaveLength(0)
  })
  it("says nothing about an empty box or a real amount", () => {
    expect(["", "0.50", "12,500"].map(spend.spendProblem)).toEqual([null, null, null])
  })
})

describe("N8 Joined comes from Selected on a job, and leaving it has to be confirmed", () => {
  const asks = { ok: false, fields: { confirmStage: expect.any(String) } }
  const refused = (why: RegExp) => ({ ok: false, error: expect.stringMatching(why) })
  const change = async (id: string, key: string, confirmed?: boolean) =>
    changeLeadStage({ type: "candidate", id, version: (await read(id)).updatedAt.toISOString(), stageId: stage(key).id, date: today, reason: "", ...(confirmed ? { confirmed } : {}) } as Parameters<typeof changeLeadStage>[0])

  it("in the stage dialog", async () => {
    const { id } = await lead("candidate", "No Job Yet")
    // No employer on record: said where to put it, whatever is confirmed and whatever stage they are at.
    for (const key of ["interview", "selected"]) {
      expect(await change(id, "joined", true)).toMatchObject(refused(/Which job did No Job Yet join/))
      expect(await change(id, key)).toMatchObject({ ok: true })
    }
    const { candidate, now } = await share("Has A Job")
    expect(await change(candidate.id, "joined", true)).toMatchObject(refused(/after Selected/))
    expect(await change(candidate.id, "interview")).toMatchObject({ ok: true })
    expect(await change(candidate.id, "joined", true)).toMatchObject(refused(/after Selected/))
    expect(await change(candidate.id, "selected")).toMatchObject({ ok: true })
    expect(await change(candidate.id, "joined")).toMatchObject(asks)
    expect(await change(candidate.id, "joined", true)).toMatchObject({ ok: true })
    expect(await now()).toMatchObject({ outcome: "joined", employerLeadId: expect.any(String) })
    expect(await change(candidate.id, "interview")).toMatchObject(asks)
    expect(candidateStep(await now())).toBe("joined")
    expect(await change(candidate.id, "interview", true)).toMatchObject({ ok: true })
    expect(candidateStep(await now())).toBe("interview")
  })

  it("in the edit form, by its stage or by a joining date, but not for another change to a joined candidate", async () => {
    const { candidate, now } = await share("Edited")
    const { id } = candidate
    const edit = async (values: Record<string, string>) => {
      const row = await read(id)
      const form = new FormData()
      const all = { id, leadType: "candidate", name: row.name, enquiryDate: today, sourceId: String(source.id), stageId: String(row.stageId), version: row.updatedAt.toISOString(), ...values }
      for (const [k, v] of Object.entries(all)) form.set(k, v)
      return updateRecruitmentLead(form)
    }
    expect(await edit({ stageId: String(stage("joined").id), confirmStage: "yes" })).toMatchObject(refused(/after Selected/))
    expect(await edit({ date_joining_date: today, confirmStage: "yes" })).toMatchObject(refused(/after Selected/))
    expect(await stageOf(id)).toBe("cv_shared")
    expect(await edit({ stageId: String(stage("selected").id) })).toMatchObject({ ok: true })
    expect(await edit({ date_joining_date: today, confirmStage: "yes" })).toMatchObject({ ok: true })
    expect(await stageOf(id)).toBe("joined")
    expect(candidateStep(await now())).toBe("joined")
    expect(await edit({ name: "Edited Again" })).toMatchObject({ ok: true })
    expect(await edit({ stageId: String(stage("interview").id) })).toMatchObject(asks)
    expect(await edit({ stageId: String(stage("interview").id), confirmStage: "yes" })).toMatchObject({ ok: true })
    expect((await read(id)).milestoneDates).not.toHaveProperty("joining_date")
  })

  it("in the form for a new candidate", async () => {
    const form = new FormData()
    const all = { name: "Joined At Once", enquiryDate: today, sourceId: String(source.id), stageId: String(stage("joined").id) }
    for (const [k, v] of Object.entries(all)) form.set(k, v)
    expect(await createCandidateAction(form)).toMatchObject({ fields: { stageId: expect.stringMatching(/needs the job/) } })
    expect(await db.select().from(s.leads).where(eq(s.leads.name, "Joined At Once"))).toHaveLength(0)
  })

  it("for a shared CV: board, button and details", async () => {
    const { candidate, move } = await share("Board Jump")
    for (const confirmed of [false, true]) expect(await move("joined", confirmed)).toMatchObject(refused(/after Selected/))
    expect(await stageOf(candidate.id)).toBe("cv_shared")
    expect(await move("selected")).toMatchObject({ ok: true })
    expect(await move("joined")).toMatchObject({ ok: true })
    expect(await move("interview")).toMatchObject(asks)
    expect(await move("out")).toMatchObject(asks)
    expect(await stageOf(candidate.id)).toBe("joined")
  })
})

describe("N3 a stage changed on the candidate's own record", () => {
  const change = async (id: string, key: string, confirmed = false) =>
    changeLeadStage({ type: "candidate", id, version: (await read(id)).updatedAt.toISOString(), stageId: stage(key).id, date: today, reason: "", confirmed } as Parameters<typeof changeLeadStage>[0])
  /** What each screen reads: the record's stage, the Jobs tab (step, main button) and the vacancy board's columns. */
  async function screens(candidateId: string, vacancyId: string) {
    const jobs = await candidateRecruitment(db, ORG, candidateId)
    const page = await vacanciesPageData(db, ORG, { view: "all", focus: vacancyId })
    const share = jobs.submissions.find((x) => x.vacancyId === vacancyId)!
    return {
      stage: await stageOf(candidateId),
      job: candidateStep(share),
      button: STEP_AFTER[candidateStep(share)] ?? null,
      board: stepCounts(page.vacancies.find((v) => v.id === vacancyId)!.submissions),
    }
  }
  const NONE = { shared: 0, interview: 0, selected: 0, joined: 0, out: 0 }
  async function onVacancy(name: string, key = "new_enquiry") {
    const [candidate, employer] = [await lead("candidate", name, key), await lead("employer", `${name} employer`)]
    const vacancy = await saveVacancyAction({ employerLeadId: employer.id, title: "Nurse", positions: 1, status: "open", openedDate: today })
    if (!vacancy.ok) throw new Error(vacancy.error)
    const r = await createSubmissionAction({ candidateLeadId: candidate.id, employerLeadId: employer.id, vacancyId: vacancy.data.id, sharedDate: today })
    if (!r.ok) throw new Error(r.error)
    return { id: candidate.id, vacancyId: vacancy.data.id, shareId: r.data.id }
  }

  it("moves the job with it: record, Jobs tab, button and board agree, forward and back", async () => {
    const { id, vacancyId } = await onVacancy("Overall Interview")
    for (const [key, step, button] of [["interview", "interview", "selected"], ["selected", "selected", "joined"], ["joined", "joined", null], ["cv_shared", "shared", "interview"], ["interview", "interview", "selected"]] as const) {
      expect(await change(id, key, true), key).toMatchObject({ ok: true })
      expect(await screens(id, vacancyId), key).toEqual({ stage: key, job: step, button, board: { ...NONE, [step]: 1 } })
    }
  })

  it("a first job starts where the candidate already is, a new one after a rejection at CV shared", async () => {
    const { id, vacancyId, shareId } = await onVacancy("Already At Interview", "interview")
    expect(await screens(id, vacancyId)).toMatchObject({ stage: "interview", job: "interview" })
    expect(await updateSubmissionAction({ id: shareId, interviewStage: "interview_scheduled", outcome: "rejected" })).toMatchObject({ ok: true })
    const other = await lead("employer", "Next Employer")
    expect(await createSubmissionAction({ candidateLeadId: id, employerLeadId: other.id, sharedDate: today })).toMatchObject({ ok: true })
    expect(await stageOf(id)).toBe("cv_shared")
  })

  it("with two jobs it says where to choose, and rejecting the candidate ends both", async () => {
    const { id } = await onVacancy("Two Offers")
    const other = await lead("employer", "Other Employer")
    await createSubmissionAction({ candidateLeadId: id, employerLeadId: other.id, sharedDate: today })
    expect(await change(id, "interview")).toMatchObject({ ok: false, error: expect.stringMatching(/2 jobs in progress.*Jobs tab/) })
    expect(await stageOf(id)).toBe("cv_shared")
    expect(await change(id, "contacted")).toMatchObject({ ok: false, error: expect.stringMatching(/Not selected or Candidate withdrew/) })
    expect(await change(id, "rejected", true)).toMatchObject({ ok: true })
    const shares = await db.select().from(s.candidateSubmissions).where(eq(s.candidateSubmissions.candidateLeadId, id))
    expect(shares.map(candidateStep)).toEqual(["out", "out"])
  })

  it("a rejected candidate put back on a job is in progress again; on hold stays on hold and its job waits", async () => {
    const { id, vacancyId, shareId } = await onVacancy("Second Chance")
    await change(id, "rejected", true)
    expect(await updateSubmissionAction({ id: shareId, interviewStage: "cv_shared", outcome: "pending" })).toMatchObject({ ok: true })
    expect(await screens(id, vacancyId)).toMatchObject({ stage: "cv_shared", job: "shared" })
    expect(await change(id, "on_hold")).toMatchObject({ ok: true })
    expect(await screens(id, vacancyId)).toMatchObject({ stage: "on_hold", job: "shared" })
  })
})

it("every create form starts with the person adding the record, when they are in the team", () => {
  expect(team.defaultAssignee(["Asha", "Meera"], " Asha ")).toBe("Asha")
  expect(team.defaultAssignee(["Meera"], "Preview")).toBeUndefined()
})
