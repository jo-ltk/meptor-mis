/** Owner decisions of 25 Dec 2026: different person on a known phone is skipped until picked; out of Joined is out of the reports. */
import { PGlite } from "@electric-sql/pglite"
import { eq } from "drizzle-orm"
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

import { counts, newSection, type Section } from "@/app/(app)/dashboard/imports/import-sections"
import { changeLeadStage } from "@/app/(app)/dashboard/leads/lead-changes-actions"
import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { addDays, today as todayFn } from "@/lib/dates"
import { loadEngine } from "@/lib/reporting/load"
import { funnel } from "@/lib/reporting/reports"
import { ensureTestUserWithOrg } from "./helpers/tenant-fixture"

const ORG = auth.user.activeOrganisationId
const today = todayFn()
const day = (n: number) => addDays(today, n)
let client: PGlite
let db: Db
let stages: (typeof s.stageDefinitions.$inferSelect)[] = []
let source: typeof s.leadSources.$inferSelect
const stage = (key: string) => stages.find((x) => x.leadType === "candidate" && x.key === key)!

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

/** A candidate at Selected who is then moved through `moves`, with what the reports say about them afterwards. */
async function candidate(moves: [key: string, on: string][]) {
  const [row] = await db
    .insert(s.leads)
    .values({ organisationId: ORG, leadType: "candidate", name: "Move Me", enquiryDate: day(-20), sourceRaw: source.name, sourceId: source.id, platform: source.platform, stageId: stage("selected").id })
    .returning()
  const [employer] = await db
    .insert(s.leads)
    .values({ organisationId: ORG, leadType: "employer", name: "Employer", enquiryDate: day(-20), sourceRaw: source.name, sourceId: source.id, platform: source.platform, stageId: stages.find((x) => x.leadType === "employer")!.id })
    .returning()
  await db.insert(s.candidateSubmissions).values({ organisationId: ORG, candidateLeadId: row.id, employerLeadId: employer.id, sharedDate: day(-15), interviewStage: "interviewed", outcome: "selected" })
  await db.insert(s.leadStageEvents).values({ organisationId: ORG, leadId: row.id, stageId: stage("selected").id, eventSource: "confirmed", eventDate: day(-12) })
  let version = row.updatedAt.toISOString()
  for (const [key, date] of moves) {
    const r = await changeLeadStage({ type: "candidate", id: row.id, version, stageId: stage(key).id, date, reason: "", note: "", confirmed: true } as Parameters<typeof changeLeadStage>[0])
    if (!r.ok) throw new Error(r.error)
    version = r.data.version
  }
  const m = await loadEngine(db)
  const joined = (from: string, to: string) => {
    const mine = { pred: (l: { id: string }) => l.id === row.id }
    const r = { from, to }
    return [m.reached(r, stage("joined") as never, mine).length, m.entered(r, ["won"], mine).length]
  }
  const history = await db.select().from(s.leadStageEvents).where(eq(s.leadStageEvents.leadId, row.id))
  const audits = await db.select().from(s.auditLogs).where(eq(s.auditLogs.entityId, row.id))
  return { id: row.id, m, joined, joinedRows: history.filter((e) => e.stageId === stage("joined").id).length, audits: audits.length }
}

describe("a candidate moved out of Joined", () => {
  it("counts as joined while they are", async () => {
    const c = await candidate([["joined", day(-10)]])
    expect(c.joined(day(-30), today)).toEqual([1, 1])
  })

  it.each(["interview", "rejected", "on_hold"])("to %s leaves the reports, and keeps history and audit", async (to) => {
    const c = await candidate([
      ["joined", day(-10)],
      [to, day(-5)],
    ])
    expect(c.joined(day(-30), today)).toEqual([0, 0])
    const reach = c.m.firstReach.get(c.id)!
    expect(reach.has(stage("joined").rank!)).toBe(false)
    expect(reach.get(stage("selected").rank!)).toBe(day(-12)) // the stages before it still count
    expect(c.joinedRows).toBe(1)
    expect(c.audits).toBe(2)
    expect(c.m.datedEvents.get(c.id)!.some((e) => e.stage.key === "joined" && e.undone)).toBe(true)
  })

  it("joined again counts once, on the new day, also when the slip was put right the same day", async () => {
    for (const out of [day(-5), day(-10)]) {
      const c = await candidate([
        ["joined", day(-10)],
        ["interview", out],
        ["selected", day(-2)],
        ["joined", day(-2)],
      ])
      expect(c.joined(day(-30), day(-3))).toEqual([0, 0])
      expect(c.joined(day(-2), today)).toEqual([1, 1])
      expect(c.joinedRows).toBe(2)
    }
  })

  it("the funnel counts only the ones who are joined", async () => {
    const m = await loadEngine(db)
    const now = (await db.select().from(s.leads)).filter((l) => l.stageId === stage("joined").id).length
    expect(funnel(m, { from: day(-30), to: today }, "candidate").rows.find((r) => r.key === "joined")!.total).toBe(now)
  })
})

describe("import screen: same phone, another name or position", () => {
  const row = (id: number, alreadyHere: boolean) => ({ id, alreadyHere, status: "possible_duplicate" }) as Section["rows"][number]
  const section = (picked: number[]): Section => ({
    ...newSection({} as Section["sheet"], "candidate", {}),
    review: { batch: { new: 3, review: 3, update: 0, unchanged: 0, duplicate: 0, invalid: 0 }, alreadyHere: 1 } as Section["review"],
    rows: [row(1, true), row(2, false), row(3, false)],
    picked: new Set(picked),
  })
  it("is skipped unless picked, and the numbers say so", () => {
    expect(counts(section([]))).toMatchObject({ add: 3, here: 1, different: 2 })
    expect(counts(section([2]))).toMatchObject({ add: 4, here: 1, different: 1 })
    expect(counts(section([1, 2, 3]))).toMatchObject({ add: 6, here: 0, different: 0 })
  })
})
