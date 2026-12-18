/**
 * Reporting regression guard: the selective loaders (lead pages, follow-ups) and the engine's indexed lookups must give
 * exactly the figures the original full-load engine gave. The golden file was produced by the ORIGINAL code (full
 * `loadEngine` for every page) on this deterministic synthetic dataset, before any optimisation, and is never regenerated
 * by the optimised code unless UPDATE_REPORTING_GOLDEN=1 is set on purpose.
 */
import fs from "node:fs"
import path from "node:path"
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { addDays, monthRange, weekRange } from "@/lib/dates"
import type { LeadType, Platform } from "@/lib/domain"
import type { MisEngine } from "@/lib/reporting/engine"
import { employerPerformance, hrServiceStatus } from "@/lib/reporting/client"
import { loadEngine } from "@/lib/reporting/load"
import {
  bucketRanges,
  dashboard,
  funnel,
  hrServicePerformance,
  incomeSummary,
  monthly,
  nonConversion,
  peoplePerformance,
  platformSummary,
  sourcePerformance,
  weekly,
} from "@/lib/reporting/reports"
import { ensureTestUserWithOrg, TEST_ORG_ID } from "./helpers/tenant-fixture"

const GOLDEN = path.join(__dirname, "fixtures", "reporting-golden.json")
const TODAY = "2026-11-20"
const RANGES = [
  { from: "2026-11-01", to: "2026-11-30" },
  { from: "2026-10-01", to: "2026-12-31" },
  { from: "2026-11-16", to: "2026-11-22" },
]
const TYPES: LeadType[] = ["candidate", "employer", "hr_service"]
const PLATFORMS: Platform[] = ["google", "meta", "other"]

let client: PGlite
let db: Db

/** Deterministic PRNG (mulberry32) so the dataset is identical on every run. */
function rng(seed: number) {
  return () => {
    seed |= 0
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const uuid = (prefix: number, n: number) => `${String(prefix).padStart(8, "0")}-0000-4000-8000-${String(n).padStart(12, "0")}`

async function seed() {
  const r = rng(20261120)
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)]
  const day = (from: string, span: number) => addDays(from, Math.floor(r() * span))
  const stages = await db.select().from(s.stageDefinitions)
  const sources = await db
    .insert(s.leadSources)
    .values([
      { organisationId: TEST_ORG_ID, name: "Google Ads", platform: "google" },
      { organisationId: TEST_ORG_ID, name: "Facebook", platform: "meta" },
      { organisationId: TEST_ORG_ID, name: "Instagram", platform: "meta" },
      { organisationId: TEST_ORG_ID, name: "Website", platform: "other" },
    ])
    .returning()

  const leads: (typeof s.leads.$inferInsert)[] = []
  const hr: (typeof s.hrServiceLeads.$inferInsert)[] = []
  const events: (typeof s.leadStageEvents.$inferInsert)[] = []
  for (let i = 0; i < 420; i++) {
    const type = pick(TYPES)
    const typeStages = stages.filter((x) => x.leadType === type)
    const pipeline = typeStages.filter((x) => x.rank !== null).sort((a, b) => a.rank! - b.rank!)
    const current = pick(typeStages)
    const src = r() < 0.15 ? null : pick(sources)
    const id = uuid(1, i)
    leads.push({
      organisationId: TEST_ORG_ID,
      id,
      leadType: type,
      externalId: `L${i}`,
      name: `Lead ${i}`,
      enquiryDate: day("2026-08-01", 150),
      sourceId: src?.id ?? null,
      sourceRaw: src ? null : pick(["Walk-in", "Referral", null]),
      platform: src?.platform ?? "other",
      stageId: current.id,
      assignedTo: pick(["Asha", "Bala", "Chitra", null]),
      location: pick(["Kochi", "Chennai", null]),
      jobRole: type === "candidate" ? pick(["Nurse", "Welder", null]) : null,
      positionsRequired: type === "employer" ? pick([1, 3, 5, null]) : null,
      recruitmentStatus: type === "employer" ? pick(["Active", "Paused", null]) : null,
      placementStatus: type === "employer" ? pick(["Open", "Filled", null]) : null,
      nextFollowUpDate: r() < 0.6 ? day("2026-10-15", 70) : null,
      nonConversionReason: current.category === "lost" ? pick(["Budget", "No response", null]) : null,
      isDemo: r() < 0.1,
      archivedAt: r() < 0.06 ? new Date("2026-11-10T00:00:00Z") : null,
    })
    if (type === "hr_service")
      hr.push({
        organisationId: TEST_ORG_ID,
        leadId: id,
        serviceType: pick(["Payroll", "Compliance", null]),
        followUpDate: r() < 0.5 ? day("2026-10-20", 60) : null,
        conversionStatus: pick(["Converted", "Pending", null]),
        consultationStatus: pick(["Done", "Scheduled", null]),
        proposalAgreementStatus: pick(["Sent", null]),
        followUpStatus: pick(["Completed", "Pending", null]),
      })
    if (r() < 0.3)
      events.push({
        organisationId: TEST_ORG_ID,
        leadId: id,
        stageId: pick(pipeline).id,
        eventSource: "baseline",
        eventDate: day("2026-08-01", 40),
      })
    const reached = Math.floor(r() * pipeline.length)
    let d = "2026-09-01"
    for (let k = 0; k < reached; k++) {
      d = addDays(d, 1 + Math.floor(r() * 25))
      events.push({
        organisationId: TEST_ORG_ID,
        leadId: id,
        stageId: pipeline[k].id,
        eventSource: r() < 0.5 ? "confirmed" : "observed",
        eventDate: d,
        observedFrom: addDays(d, -7),
      })
    }
  }
  await db.insert(s.leads).values(leads)
  await db.insert(s.hrServiceLeads).values(hr)
  for (let i = 0; i < events.length; i += 500)
    await db
      .insert(s.leadStageEvents)
      .values(events.slice(i, i + 500))
      .onConflictDoNothing()

  const income: (typeof s.incomeEntries.$inferInsert)[] = []
  const payments: (typeof s.incomePayments.$inferInsert)[] = []
  for (let i = 0; i < 260; i++) {
    const id = uuid(2, i)
    const currency = r() < 0.8 ? "INR" : "USD"
    const status = pick(["proposed", "expected", "invoiced", "partly_paid", "paid", "cancelled"])
    const amount = Math.round(r() * 200000) / 100
    income.push({
      organisationId: TEST_ORG_ID,
      id,
      externalId: `I${i}`,
      incomeDate: day("2026-06-01", 210),
      incomeType: pick(["candidate", "employer", "hr_service"]),
      status,
      amount,
      currency,
      invoiceDate: r() < 0.6 ? day("2026-07-01", 180) : null,
      relatedLeadId: r() < 0.4 ? uuid(1, Math.floor(r() * 420)) : null,
      isDemo: r() < 0.1,
    })
    const n = status === "paid" || status === "partly_paid" ? 1 + Math.floor(r() * 3) : 0
    for (let k = 0; k < n; k++)
      payments.push({
        organisationId: TEST_ORG_ID,
        incomeEntryId: id,
        paymentDate: day("2026-07-01", 180),
        amount: Math.round(r() * 50000) / 100,
        currency,
        dedupeKey: `p${i}-${k}`,
      })
  }
  await db.insert(s.incomeEntries).values(income)
  await db.insert(s.incomePayments).values(payments)
  const targets: (typeof s.targets.$inferInsert)[] = []
  for (const m of ["2026-09-01", "2026-10-01", "2026-11-01", "2026-12-01"])
    for (const t of ["candidate", "employer", "hr_service", "all"]) {
      targets.push({
        organisationId: TEST_ORG_ID,
        periodType: "month",
        periodStart: m,
        incomeType: t,
        targetAmount: 100000 + Math.floor(r() * 50000),
        currency: "INR",
      })
      targets.push({
        organisationId: TEST_ORG_ID,
        periodType: "month",
        periodStart: m,
        incomeType: t,
        targetAmount: 1000 + Math.floor(r() * 500),
        currency: "USD",
        isDemo: true,
      })
    }
  await db.insert(s.targets).values(targets)
  await db.insert(s.exchangeRates).values({
    organisationId: TEST_ORG_ID,
    fromCurrency: "USD",
    toCurrency: "INR",
    rate: 83.1,
    effectiveFrom: "2026-01-01",
    verified: true,
  })
}

/** Everything the lead module page reads from the engine for one lead type (and optional ad platform). */
function leadModuleView(m: MisEngine, type: LeadType, platform: Platform | undefined, weekStartDay: number) {
  return RANGES.map((range) => {
    const won = m.wonStage(type)
    return {
      funnel: funnel(m, range, type, { platform }),
      wonCount: won ? m.reached(range, won).length : 0,
      overdue: m.followUpsOverdue(range, { type }).map((l) => l.id),
      due: m.followUpsDue(range, { type }).map((l) => l.id),
      leads: m
        .leadsOf({ type })
        .map((l) => [l.id, m.currentStage(l)?.label, l.sourceName, l.nextFollowUp, l.serviceType, l.conversionStatus]),
      trend: bucketRanges(range, weekStartDay).map((b) => PLATFORMS.map((p) => m.enquiries(b.range, { type, platform: p }).length)),
      distribution: m.stageDistribution(type).map((d) => [d.stage.key, d.count]),
      employer: type === "employer" ? employerPerformance(m, range) : null,
      hr:
        type === "hr_service"
          ? {
              status: hrServiceStatus(m, range),
              services: hrServicePerformance(m, range),
              reasons: nonConversion(m, range, "hr_service"),
              byPlatform: PLATFORMS.map((p) => [
                m.enquiries(range, { type, platform: p }).length,
                m.wonStage(type) ? m.reached(range, m.wonStage(type)!, { platform: p }).length : 0,
              ]),
            }
          : null,
    }
  })
}

function followUpsView(m: MisEngine) {
  return {
    overdue: m.followUpsOverdue({ from: "2000-01-01", to: TODAY }).map((l) => [l.id, l.nextFollowUp, m.currentStage(l)?.label]),
    upcoming: m.followUpsDue({ from: TODAY, to: addDays(TODAY, 14) }).map((l) => [l.id, l.nextFollowUp]),
  }
}

function fullReports(m: MisEngine) {
  return {
    dashboard: RANGES.map((r) => dashboard(m, r)),
    weekly: weekly(m, weekRange(TODAY, m.settings.weekStartDay)),
    monthly: monthly(m, "2026-11-01"),
    monthlyPrev: monthly(m, "2026-10-01"),
    platform: RANGES.map((r) => platformSummary(m, r)),
    income: RANGES.map((r) => incomeSummary(m, r)),
    nonConversion: RANGES.map((r) => nonConversion(m, r)),
    sources: RANGES.map((r) => sourcePerformance(m, r)),
    people: RANGES.map((r) => peoplePerformance(m, r)),
    month: monthRange(TODAY),
  }
}

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await ensureTestUserWithOrg(db, { id: "mgr", name: "Manager", email: "mgr@example.com", role: "manager" })
  await seed()
}, 120_000)
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})

/** Round-trips through JSON so undefined/NaN/-0 compare exactly as they would be rendered. */
const plain = (v: unknown) => JSON.parse(JSON.stringify(v))

async function current() {
  const full = await loadEngine(db, { today: TODAY })
  const weekStartDay = full.settings.weekStartDay
  const out: Record<string, unknown> = {
    full: fullReports(full),
    followUps: followUpsView(await loadEngine(db, { today: TODAY, ...FOLLOW_UPS_OPTS })),
  }
  for (const type of TYPES)
    for (const platform of [undefined, "meta", "google"] as const) {
      const m = await loadEngine(db, { today: TODAY, platform, ...leadModuleOpts(type) })
      out[`lead:${type}:${platform ?? "all"}`] = leadModuleView(m, type, platform, weekStartDay)
    }
  return plain(out)
}

// The options each page now passes to loadEngine (the golden values were produced with none of them).
const FOLLOW_UPS_OPTS = { money: false } as const
const leadModuleOpts = (type: LeadType) => ({ leadTypes: [type], money: false }) as const

describe("reporting figures are unchanged by the selective loaders", () => {
  it("matches the golden output of the original full-load engine", async () => {
    const now = await current()
    if (process.env.UPDATE_REPORTING_GOLDEN === "1" || !fs.existsSync(GOLDEN)) {
      fs.mkdirSync(path.dirname(GOLDEN), { recursive: true })
      fs.writeFileSync(GOLDEN, JSON.stringify(now))
      if (process.env.UPDATE_REPORTING_GOLDEN !== "1") throw new Error("Golden file was missing and has been written; re-run to compare.")
      return
    }
    const golden = JSON.parse(fs.readFileSync(GOLDEN, "utf8"))
    expect(Object.keys(now).sort()).toEqual(Object.keys(golden).sort())
    for (const k of Object.keys(golden)) expect(now[k], k).toEqual(golden[k])
  }, 120_000)

  it("the dataset exercises every branch the figures depend on", async () => {
    const m = await loadEngine(db, { today: TODAY })
    expect(m.leads.length).toBeGreaterThan(300)
    expect(m.income.length).toBeGreaterThan(150)
    expect(m.allEvents.some((e) => e.source === "baseline")).toBe(true)
    expect(m.currencies()).toEqual(["INR", "USD"])
    const d = dashboard(m, RANGES[0])
    expect(d.kpis.candidateEnquiries.value + d.kpis.employerEnquiries.value + d.kpis.hrEnquiries.value).toBeGreaterThan(0)
    expect(d.money.some((x) => x.collected > 0)).toBe(true)
  }, 120_000)
})
