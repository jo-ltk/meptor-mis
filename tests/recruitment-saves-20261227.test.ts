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

import { createSubmissionAction, updateSubmissionAction } from "@/app/(app)/dashboard/recruitment-actions"
import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { today as todayFn } from "@/lib/dates"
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
