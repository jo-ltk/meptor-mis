/**
 * Reporting-history cache (loadEngine `cacheScope`): reused only while nothing in a reporting table changed, never shared
 * between scopes, and always giving exactly the figures of a fresh, uncached load.
 */
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { PGlite } from "@electric-sql/pglite"
import { eq, sql } from "drizzle-orm"
import { drizzle } from "drizzle-orm/pglite"
import { PgDialect } from "drizzle-orm/pg-core"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import type { AppSettings } from "@/lib/config/defaults"
import { clearEngineDataCache, engineCacheScope, loadEngine, reportDataFingerprint } from "@/lib/reporting/load"
import type { MisEngine } from "@/lib/reporting/engine"
import { dashboard, incomeSummary } from "@/lib/reporting/reports"
import { getSettings } from "@/lib/settings"
import { ensureTestUserWithOrg, TEST_ORG_ID } from "./helpers/tenant-fixture"

const TODAY = "2026-11-20"
const RANGE = { from: "2026-10-01", to: "2026-11-30" }
const SCOPE = engineCacheScope(TEST_ORG_ID, "admin", "manager")
let client: PGlite
let db: Db
let settings: AppSettings

const plain = (v: unknown) => JSON.parse(JSON.stringify(v))
const view = (m: MisEngine) =>
  plain({
    dashboard: dashboard(m, RANGE),
    income: incomeSummary(m, RANGE),
    leads: m.leadsOf({}).map((l) => [l.id, l.name, m.currentStage(l)?.label, l.nextFollowUp]),
  })
const load = (cacheScope?: string) => loadEngine(db, { today: TODAY, settings, dataMode: "live", cacheScope })
/** Cached result must always equal a fresh uncached read of the same data. */
async function expectFresh(m: MisEngine) {
  expect(view(m)).toEqual(view(await load()))
}

/** The statements a load sent. The history query is the one with the materialised tables; a fingerprint has none. */
const sent = (exec: { mock: { calls: unknown[][] } }) => exec.mock.calls.map(([q]) => new PgDialect().sqlToQuery(q as never).sql)
const historyReads = (exec: { mock: { calls: unknown[][] } }) => sent(exec).filter((q) => q.includes("AS MATERIALIZED")).length

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await ensureTestUserWithOrg(db, { id: "mgr", name: "Manager", email: "mgr@example.com", role: "manager" })
  settings = await getSettings(db)
  const stages = (await db.select().from(s.stageDefinitions))
    .filter((x) => x.leadType === "candidate" && x.rank !== null)
    .sort((a, b) => a.rank! - b.rank!)
  const leads = Array.from({ length: 30 }, (_, i) => ({
    organisationId: TEST_ORG_ID,
    id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    leadType: "candidate",
    externalId: `C${i}`,
    name: `Lead ${i}`,
    enquiryDate: `2026-10-${String(1 + (i % 28)).padStart(2, "0")}`,
    platform: i % 2 ? "google" : "meta",
    stageId: stages[i % stages.length].id,
  }))
  await db.insert(s.leads).values(leads)
  await db.insert(s.leadStageEvents).values(
    leads.map((l, i) => ({
      organisationId: TEST_ORG_ID,
      leadId: l.id,
      stageId: stages[1 + (i % (stages.length - 1))].id,
      eventSource: "confirmed",
      eventDate: "2026-11-02",
    })),
  )
  await db.insert(s.incomeEntries).values({
    organisationId: TEST_ORG_ID,
    id: "00000000-0000-4000-9000-000000000001",
    externalId: "I1",
    incomeDate: "2026-11-01",
    incomeType: "candidate",
    status: "invoiced",
    amount: 1000,
    currency: "INR",
  })
}, 120_000)
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})
beforeEach(() => clearEngineDataCache())
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe("reporting-history cache", () => {
  it("reuses the rows when nothing changed: one fingerprint query, no history query, same figures", async () => {
    const first = await load(SCOPE)
    const exec = vi.spyOn(db, "execute")
    const second = await load(SCOPE)
    expect(exec).toHaveBeenCalledTimes(1) // fingerprint only
    expect(second).toBe(first) // shared: an engine never changes
    await expectFresh(second)
  })

  it("re-reads after any insert, update or delete in a reporting table", async () => {
    await load(SCOPE)
    const changes: (() => Promise<unknown>)[] = [
      () => db.update(s.leads).set({ name: "Renamed" }).where(eq(s.leads.externalId, "C3")),
      () => db.update(s.leads).set({ nextFollowUpDate: "2026-11-25" }).where(eq(s.leads.externalId, "C4")),
      () => db.update(s.incomeEntries).set({ amount: 2500 }).where(eq(s.incomeEntries.externalId, "I1")),
      () =>
        db.insert(s.incomePayments).values({
          organisationId: TEST_ORG_ID,
          incomeEntryId: "00000000-0000-4000-9000-000000000001",
          paymentDate: "2026-11-10",
          amount: 400,
          currency: "INR",
          dedupeKey: "cache-test",
        }),
      // As the app does it: a stage event only changes together with its lead.
      () =>
        db.transaction(async (tx) => {
          const [{ leadId }] = await tx.select({ leadId: s.leadStageEvents.leadId }).from(s.leadStageEvents).orderBy(s.leadStageEvents.id).limit(1)
          await tx.execute(sql`DELETE FROM lead_stage_events WHERE id = (SELECT min(id) FROM lead_stage_events)`)
          await tx.update(s.leads).set({ updatedAt: new Date() }).where(eq(s.leads.id, leadId))
        }),
      () =>
        db
          .update(s.leads)
          .set({ archivedAt: new Date("2026-11-15T00:00:00Z") })
          .where(eq(s.leads.externalId, "C5")),
    ]
    for (const change of changes) {
      const before = await reportDataFingerprint(db)
      await change()
      expect(await reportDataFingerprint(db)).not.toBe(before)
      const exec = vi.spyOn(db, "execute")
      const m = await load(SCOPE)
      expect(exec).toHaveBeenCalledTimes(2) // fingerprint + history: the stored copy was not used
      exec.mockRestore()
      await expectFresh(m)
    }
  })

  it("stage events are written only where the lead or the import batch is saved with them", () => {
    // The fingerprint leaves the events out. A new writer must also save the lead (or import batch) in its transaction, then be listed here.
    const writers = readdirSync("src", { recursive: true, encoding: "utf8" })
      .filter((f) => /\.tsx?$/.test(f) && /(insert|update|delete)\(\s*(s|schema)?\.?leadStageEvents\b/.test(readFileSync(join("src", f), "utf8")))
      .map((f) => f.replaceAll("\\", "/"))
    expect(writers.sort()).toEqual([
      "app/(app)/dashboard/candidate-actions.ts",
      "app/(app)/dashboard/leads-actions.ts",
      "lib/imports/service.ts",
      "lib/lead-milestones-db.ts",
      "lib/recruitment/lead-changes.ts",
      "lib/recruitment/stage-sync.ts",
    ])
  })

  it("never shares rows between scopes (organisation or roles)", async () => {
    await load(SCOPE)
    for (const other of [
      engineCacheScope("00000000-0000-0000-0000-000000000002", "admin", "manager"),
      engineCacheScope(TEST_ORG_ID, "member", "manager"),
      engineCacheScope(TEST_ORG_ID, "admin", "viewer"),
    ]) {
      const exec = vi.spyOn(db, "execute")
      await load(other)
      expect(historyReads(exec)).toBe(1)
      exec.mockRestore()
    }
  })

  it("keeps load variants apart (lead types, money)", async () => {
    await loadEngine(db, { today: TODAY, settings, dataMode: "live", cacheScope: SCOPE, leadTypes: ["candidate"], money: false })
    const exec = vi.spyOn(db, "execute")
    const full = await load(SCOPE)
    expect(historyReads(exec)).toBe(1)
    await expectFresh(full)
  })

  it("a stored full load also serves pages that need less of it, until the data changes", async () => {
    const less = { today: TODAY, settings, dataMode: "live", leadTypes: ["candidate"], money: false } as const
    const full = await load(SCOPE)
    const exec = vi.spyOn(db, "execute")
    expect(await loadEngine(db, { ...less, cacheScope: SCOPE })).toBe(full)
    expect(historyReads(exec)).toBe(0)
    // A platform or a period loads other figures, and another role may see less: never from the full copy.
    await loadEngine(db, { ...less, platform: "google", cacheScope: SCOPE })
    await loadEngine(db, { ...less, dateRange: { from: "2026-11-01", to: "2026-11-30" }, cacheScope: SCOPE })
    await loadEngine(db, { ...less, cacheScope: engineCacheScope(TEST_ORG_ID, "member", "viewer") })
    expect(historyReads(exec)).toBe(3)
    await db.update(s.leads).set({ name: "Renamed again" }).where(eq(s.leads.externalId, "C6"))
    expect(await loadEngine(db, { ...less, cacheScope: SCOPE })).not.toBe(full)
  })

  it("drops entries after 30 minutes and keeps at most 8", async () => {
    const t0 = Date.now()
    const now = vi.spyOn(Date, "now").mockReturnValue(t0)
    await load(SCOPE)
    now.mockReturnValue(t0 + 30 * 60_000 + 1)
    let exec = vi.spyOn(db, "execute")
    await load(SCOPE)
    expect(historyReads(exec)).toBe(1) // expired: read again
    exec.mockRestore()
    for (let i = 0; i < 8; i++) await load(engineCacheScope(TEST_ORG_ID, `role-${i}`, "manager"))
    exec = vi.spyOn(db, "execute")
    await load(SCOPE) // the oldest entry was evicted by the 8 newer ones
    expect(historyReads(exec)).toBe(1)
    exec.mockRestore()
    exec = vi.spyOn(db, "execute")
    await load(engineCacheScope(TEST_ORG_ID, "role-7", "manager")) // a recent one is still there
    expect(exec).toHaveBeenCalledTimes(1)
    expect(historyReads(exec)).toBe(0)
  })

  it("reads each table once in one statement (RLS verifies the signed token for every row read)", async () => {
    const exec = vi.spyOn(db, "execute")
    await load(SCOPE)
    const statements = sent(exec)
    expect(statements).toHaveLength(1)
    for (const t of ["leads", "lead_stage_events", "hr_service_leads", "income_entries", "income_payments", "import_batches"])
      expect(statements[0].match(new RegExp(`FROM "?${t}"?(?![\\w])`, "g")), t).toHaveLength(1)
  })

  it("after a change reads only the changed groups of leads, and gives the figures of a full read", async () => {
    const stages = (await db.select().from(s.stageDefinitions)).filter((x) => x.rank !== null).sort((a, b) => a.rank! - b.rank!)
    const stage = (type: string, n: number) => stages.filter((x) => x.leadType === type)[n].id
    // One lead in each of many groups (the first byte of the id), of all three types, added in another order than their ids.
    const id = (n: number) => `${((n * 37) % 256).toString(16).padStart(2, "0")}000000-0000-4000-9000-${String(n).padStart(12, "0")}`
    const type = (n: number) => (["candidate", "employer", "hr_service"] as const)[n % 3]
    const lead = (n: number, at = n) => ({
      organisationId: TEST_ORG_ID, id: id(n), leadType: type(n), name: `Group ${n}`, enquiryDate: `2026-10-${String(1 + (n % 28)).padStart(2, "0")}`,
      platform: n % 2 ? "google" : "meta", stageId: stage(type(n), 0), positionsRequired: type(n) === "employer" ? 3 : null, createdAt: new Date(Date.UTC(2026, 9, 1, 0, at)),
    })
    const event = (n: number, step: number, eventSource = "confirmed", eventDate = "2026-11-05") => ({ organisationId: TEST_ORG_ID, leadId: id(n), stageId: stage(type(n), step), eventSource, eventDate })
    await db.insert(s.leads).values(Array.from({ length: 90 }, (_, n) => lead(n)))
    await db.insert(s.leadStageEvents).values(Array.from({ length: 90 }, (_, n) => event(n, 1 + (n % 2), n % 5 ? "confirmed" : "baseline")))
    await db.insert(s.hrServiceLeads).values([2, 5, 8].map((n) => ({ organisationId: TEST_ORG_ID, leadId: id(n), serviceType: "Payroll" })))

    const everything = (m: MisEngine) => ({ ...view(m), order: m.leads, basis: m.dataBasis(RANGE), asOf: m.dataAsOf(), reach: Object.fromEntries([...m.firstReach].map(([k, v]) => [k, [...v]])) })
    const saveWithEvent = (n: number, step: number, date: string) =>
      db.transaction(async (tx) => {
        await tx.insert(s.leadStageEvents).values(event(n, step, "confirmed", date))
        await tx.update(s.leads).set({ stageId: stage(type(n), step), updatedAt: new Date() }).where(eq(s.leads.id, id(n)))
      })
    const changes: [string, () => Promise<unknown>][] = [
      ["a renamed lead", () => db.update(s.leads).set({ name: "New name" }).where(eq(s.leads.id, id(7)))],
      ["a stage move with its history", () => saveWithEvent(12, 2, "2026-11-19")],
      ["a new lead between older ones", () => db.insert(s.leads).values(lead(200, 40))],
      ["an archived lead", () => db.update(s.leads).set({ archivedAt: new Date() }).where(eq(s.leads.id, id(21)))],
      ["a deleted lead", () => db.delete(s.leads).where(eq(s.leads.id, id(33)))],
      ["an HR row", () => db.update(s.hrServiceLeads).set({ serviceType: "Hiring" }).where(eq(s.hrServiceLeads.leadId, id(5)))],
      ["a first vacancy", () => db.insert(s.vacancies).values({ organisationId: TEST_ORG_ID, employerLeadId: id(1), title: "Nurse", positions: 9, openedDate: "2026-11-01" })],
      ["a vacancy taken away", () => db.delete(s.vacancies)],
      ["money", () => db.update(s.incomeEntries).set({ amount: 4100 }).where(eq(s.incomeEntries.externalId, "I1"))],
      ["many leads at once", () => db.update(s.leads).set({ location: "Kochi" }).where(eq(s.leads.leadType, "candidate"))],
    ]
    await load(SCOPE)
    for (const [what, change] of changes) {
      await change()
      const exec = vi.spyOn(db, "execute")
      const m = await load(SCOPE)
      expect(sent(exec).filter((q) => q.includes("r_changed")), what).toHaveLength(1)
      expect(exec, what).toHaveBeenCalledTimes(2)
      exec.mockRestore()
      expect(plain(everything(m)), what).toEqual(plain(everything(await load())))
    }
    // Stages, sources and imports can touch any lead's history: everything is read again.
    await db.insert(s.leadSources).values({ organisationId: TEST_ORG_ID, name: "Walk-in (groups)" })
    const exec = vi.spyOn(db, "execute")
    const m = await load(SCOPE)
    expect(sent(exec).some((q) => q.includes("r_changed"))).toBe(false)
    exec.mockRestore()
    expect(plain(everything(m))).toEqual(plain(everything(await load())))
  })

  it("is off without a scope and with MIS_ENGINE_CACHE=off", async () => {
    await load()
    let exec = vi.spyOn(db, "execute")
    await load()
    expect(exec).toHaveBeenCalledTimes(1) // history query, no fingerprint
    exec.mockRestore()
    vi.stubEnv("MIS_ENGINE_CACHE", "off")
    await load(SCOPE)
    exec = vi.spyOn(db, "execute")
    await load(SCOPE)
    expect(exec).toHaveBeenCalledTimes(1)
  })
})
