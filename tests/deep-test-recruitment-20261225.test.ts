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
import { createRecruitmentLeadAction } from "@/app/(app)/dashboard/candidate-actions"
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
import { candidateStep, progressAt, type CandidateStep } from "@/lib/recruitment/vacancy-view"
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

describe("N8 a jump to Joined, and out of it, has to be confirmed", () => {
  const asks = { ok: false, fields: { confirmStage: expect.any(String) } }
  const change = async (id: string, key: string, confirmed?: boolean) =>
    changeLeadStage({ type: "candidate", id, version: (await read(id)).updatedAt.toISOString(), stageId: stage(key).id, date: today, reason: "", ...(confirmed ? { confirmed } : {}) } as Parameters<typeof changeLeadStage>[0])

  it("in the stage dialog", async () => {
    const { id } = await lead("candidate", "Jumps")
    expect(await change(id, "joined")).toMatchObject(asks)
    expect(await stageOf(id)).toBe("new_enquiry")
    expect(await change(id, "joined", true)).toMatchObject({ ok: true })
    expect(await change(id, "interview")).toMatchObject(asks)
    expect(await change(id, "interview", true)).toMatchObject({ ok: true })
    // Ordinary moves are not held up.
    expect(await change(id, "selected")).toMatchObject({ ok: true })
    expect(await change(id, "joined")).toMatchObject({ ok: true })
    const other = await lead("candidate", "Rejected At Once")
    expect(await change(other.id, "rejected")).toMatchObject({ ok: true })
  })

  it("in the edit form, by its stage or by a joining date, but not for another change to a joined candidate", async () => {
    const { id } = await lead("candidate", "Edited")
    const edit = async (values: Record<string, string>) => {
      const now = await read(id)
      const form = new FormData()
      const all = { id, leadType: "candidate", name: now.name, enquiryDate: today, sourceId: String(source.id), stageId: String(now.stageId), version: now.updatedAt.toISOString(), ...values }
      for (const [k, v] of Object.entries(all)) form.set(k, v)
      return updateRecruitmentLead(form)
    }
    expect(await edit({ stageId: String(stage("joined").id) })).toMatchObject(asks)
    expect(await edit({ date_joining_date: today })).toMatchObject(asks)
    expect(await stageOf(id)).toBe("new_enquiry")
    expect(await edit({ date_joining_date: today, confirmStage: "yes" })).toMatchObject({ ok: true })
    expect(await stageOf(id)).toBe("joined")
    expect(await edit({ name: "Edited Again" })).toMatchObject({ ok: true })
    expect(await edit({ stageId: String(stage("contacted").id) })).toMatchObject(asks)
  })

  it("for a shared CV: board, button and details", async () => {
    const { candidate, move } = await share("Board Jump")
    expect(await move("joined")).toMatchObject(asks)
    expect(await stageOf(candidate.id)).toBe("cv_shared")
    expect(await move("selected")).toMatchObject({ ok: true })
    expect(await move("joined")).toMatchObject({ ok: true })
    expect(await move("interview")).toMatchObject(asks)
    expect(await move("out")).toMatchObject(asks)
    expect(await stageOf(candidate.id)).toBe("joined")
  })
})

it("every create form starts with the person adding the record, when they are in the team", () => {
  expect(team.defaultAssignee(["Asha", "Meera"], " Asha ")).toBe("Asha")
  expect(team.defaultAssignee(["Meera"], "Preview")).toBeUndefined()
})
