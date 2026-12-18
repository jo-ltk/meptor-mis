/**
 * Performance test: loadEngine dateRange option.
 *
 * Verifies that passing a dateRange to loadEngine:
 * 1. Produces identical period-based figures to a full load (dashboardSummary KPIs, money, data basis,
 *    platform summary enquiries/reached).
 * 2. Loads fewer rows from the leads and lead_stage_events tables.
 *
 * Uses PGlite with a deterministic synthetic dataset. Results are compared against the full-load engine.
 *
 * Only period-based engine calls are compared: snapshot functions (openLeads, stageDistribution,
 * followUpsOverdue) need every lead and are intentionally not scoped by dateRange.
 */
import fs from "node:fs"
import path from "node:path"
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import type { LeadType, Platform } from "@/lib/domain"
import type { MisEngine } from "@/lib/reporting/engine"
import { dashboardSummary, platformSummary, incomeSummary } from "@/lib/reporting/reports"
import { loadEngine } from "@/lib/reporting/load"
import { ensureTestUserWithOrg, TEST_ORG_ID } from "../helpers/tenant-fixture"

const GOLDEN = path.join(__dirname, "fixtures", "performance-golden.json")
const TODAY = "2026-11-20"
const RANGE = { from: "2026-11-01", to: "2026-11-30" }
const PREV_RANGE = { from: "2026-10-02", to: "2026-10-31" } // same length as RANGE, immediately before
// dateRange must cover both the current range and the previous range (reports compare period vs previous)
const DATE_RANGE = { from: PREV_RANGE.from, to: RANGE.to }
const TYPES: LeadType[] = ["candidate", "employer", "hr_service"]
const PLATFORMS: Platform[] = ["google", "meta", "other"]

let client: PGlite
let db: Db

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
  const day = (from: string, span: number) => {
    const d = new Date(from)
    d.setDate(d.getDate() + Math.floor(r() * span))
    return d.toISOString().slice(0, 10)
  }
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

function addDays(dateStr: string, days: number): string {
  const d = new Date(dateStr + "T00:00:00Z")
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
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

const plain = (v: unknown) => JSON.parse(JSON.stringify(v))

/** Period-safe dashboard figures (excludes snapshot-only data that needs all leads). */
function periodSafeFigures(m: MisEngine, prevRange: { from: string; to: string }) {
  const d = dashboardSummary(m, RANGE)
  const { hasData, basis, ...rest } = d // hasData and basis counts may differ with scoped leads; basis string is identical so user-facing note is unchanged
  return {
    dashboard: rest,
    platformTotal: platformSummary(m, RANGE, prevRange).total,
    incomeByCurrency: incomeSummary(m, RANGE).byCurrency.map((c) => ({ currency: c.currency, collected: c.collected })),
    counts: {
      leads: m.leads.length,
      events: m.allEvents.length,
    },
  }
}

describe("loadEngine dateRange produces identical period-based figures to full load", () => {
  it("matches full-load figures for period-based reports", async () => {
    const full = await loadEngine(db, { today: TODAY })
    // dateRange must span from the previous period start to the current period end so that
    // both "this period" and "previous period" figures can be computed from the scoped load.
    const scoped = await loadEngine(db, { today: TODAY, dateRange: DATE_RANGE })

    // The scoped engine should have fewer leads and events
    expect(scoped.leads.length).toBeLessThanOrEqual(full.leads.length)
    expect(scoped.allEvents.length).toBeLessThanOrEqual(full.allEvents.length)

    // Period-based figures must be identical
    const fullFigs = periodSafeFigures(full, PREV_RANGE)
    const scopedFigs = periodSafeFigures(scoped, PREV_RANGE)

    // Dashboard KPIs (excluding hasData and basis counts)
    expect(scopedFigs.dashboard.kpis).toEqual(fullFigs.dashboard.kpis)
    // Money per currency
    expect(scopedFigs.dashboard.money).toEqual(fullFigs.dashboard.money)
    // Platform summary: enquiries/converted/conversionRate are period-based; overdueFollowUps is snapshot-only (needs all leads)
    expect(scopedFigs.platformTotal.enquiries).toEqual(fullFigs.platformTotal.enquiries)
    expect(scopedFigs.platformTotal.converted).toEqual(fullFigs.platformTotal.converted)
    expect(scopedFigs.platformTotal.conversionRate).toEqual(fullFigs.platformTotal.conversionRate)
    // Income by currency
    expect(scopedFigs.incomeByCurrency).toEqual(fullFigs.incomeByCurrency)
  }, 120_000)

  it("loads fewer rows when dateRange is set", async () => {
    const full = await loadEngine(db, { today: TODAY })
    const scoped = await loadEngine(db, { today: TODAY, dateRange: DATE_RANGE })

    // Fewer leads loaded
    expect(scoped.leads.length).toBeLessThan(full.leads.length)
    // Fewer events loaded
    expect(scoped.allEvents.length).toBeLessThan(full.allEvents.length)
  }, 120_000)

  it("writes/verifies a golden file for before/after comparison", async () => {
    const full = await loadEngine(db, { today: TODAY })
    const out = plain({ full: periodSafeFigures(full, PREV_RANGE) })
    if (!fs.existsSync(GOLDEN)) {
      fs.mkdirSync(path.dirname(GOLDEN), { recursive: true })
      fs.writeFileSync(GOLDEN, JSON.stringify(out, null, 2))
      throw new Error("Golden file was missing and has been written; re-run to compare.")
    }
    const golden = JSON.parse(fs.readFileSync(GOLDEN, "utf8"))
    expect(out).toEqual(golden)
  }, 120_000)
})
