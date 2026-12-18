import { describe, expect, it } from "vitest"
import { DEFAULT_STAGES } from "@/lib/config/defaults"
import type { LeadType } from "@/lib/domain"
import { MisEngine, type EngineInput, type REvent, type RLead, type RStage } from "@/lib/reporting/engine"
import { dashboard, funnel, monthly, platformSummary, weekly } from "@/lib/reporting/reports"

// Build stage definitions exactly like the database bootstrap does.
let id = 0
const STAGES: RStage[] = (["candidate", "employer", "hr_service"] as LeadType[]).flatMap((t) => {
  let rank = 0
  return DEFAULT_STAGES[t].map((s, i) => ({
    id: ++id,
    leadType: t,
    key: s.key,
    label: s.label,
    rank: s.category === "open" || s.category === "won" ? ++rank : null,
    category: s.category,
    reportLabel: s.reportLabel ?? null,
    sortOrder: i,
    isActive: true,
  }))
})
const st = (t: LeadType, key: string) => STAGES.find((s) => s.leadType === t && s.key === key)!

function lead(p: Partial<RLead> & { id: string }): RLead {
  return {
    type: "candidate",
    externalId: p.id,
    name: p.id,
    platform: "google",
    sourceName: "Google Ads",
    enquiryDate: "2026-11-02",
    stageId: st("candidate", "new_enquiry").id,
    assignedTo: null,
    location: null,
    serviceType: null,
    nonConversionReason: null,
    nextFollowUp: null,
    positionsRequired: null,
    conversionStatus: null,
    ...p,
  }
}
const ev = (
  leadId: string,
  type: LeadType,
  key: string,
  date: string,
  source: REvent["source"] = "confirmed",
  observedFrom: string | null = null,
): REvent => ({
  leadId,
  stageId: st(type, key).id,
  source,
  date,
  observedFrom,
})

function engine(over: Partial<EngineInput>) {
  return new MisEngine({
    stages: STAGES,
    leads: [],
    events: [],
    income: [],
    payments: [],
    targets: [],
    fxRates: [],
    settings: { baseCurrency: "INR", currencies: ["INR", "AED"], overdueIncludesOnHold: true, weekStartDay: 1, fyStartMonth: 4 },
    today: "2026-11-30",
    lastImportDate: null,
    ...over,
  })
}

const W1 = { from: "2026-11-02", to: "2026-11-08" }
const W2 = { from: "2026-11-09", to: "2026-11-15" }
const W3 = { from: "2026-11-16", to: "2026-11-22" }

describe("first-reach milestone logic (golden case from frappe test_milestones_counted_once_in_the_period_first_reached)", () => {
  // Lead enquired and was contacted in week 1, jumped from Contacted to CV Shared in week 2, then moved
  // back to Screening in week 3.
  const m = engine({
    leads: [lead({ id: "L1", stageId: st("candidate", "screening").id })],
    events: [
      ev("L1", "candidate", "new_enquiry", "2026-11-02", "observed"),
      ev("L1", "candidate", "contacted", "2026-11-03", "observed"),
      ev("L1", "candidate", "cv_shared", "2026-11-10", "observed"),
      ev("L1", "candidate", "screening", "2026-11-17", "observed"),
    ],
  })
  it("enquiry counted in week 1 only", () => {
    expect(m.enquiries(W1, { type: "candidate" })).toHaveLength(1)
    expect(m.enquiries(W2, { type: "candidate" })).toHaveLength(0)
  })
  it("contacted counted once, in week 1", () => {
    expect(m.reached(W1, st("candidate", "contacted"))).toHaveLength(1)
    expect(m.reached(W2, st("candidate", "contacted"))).toHaveLength(0)
  })
  it("skipped stages count when a later stage is reached", () => {
    expect(m.reached(W2, st("candidate", "screening"))).toHaveLength(1)
    expect(m.reached(W2, st("candidate", "registered"))).toHaveLength(1)
    expect(m.reached(W2, st("candidate", "cv_shared"))).toHaveLength(1)
  })
  it("moving backwards never counts a stage again", () => {
    expect(m.reached(W3, st("candidate", "screening"))).toHaveLength(0)
    expect(m.reached(W3, st("candidate", "interview"))).toHaveLength(0)
  })
})

describe("historical tracking from imports", () => {
  it("a baseline snapshot is never counted as newly reached", () => {
    const m = engine({
      leads: [lead({ id: "B", enquiryDate: "2026-09-01", stageId: st("candidate", "interview").id })],
      events: [ev("B", "candidate", "interview", "2026-11-03", "baseline")],
    })
    for (const key of ["contacted", "screening", "cv_shared", "interview"]) expect(m.reached(W1, st("candidate", key))).toHaveLength(0)
    expect(m.firstReach.get("B")?.get(st("candidate", "interview").rank!)).toBeNull()
  })

  it("observed changes after a baseline count only for stages beyond the baseline", () => {
    const m = engine({
      leads: [lead({ id: "B", enquiryDate: "2026-09-01", stageId: st("candidate", "selected").id })],
      events: [
        ev("B", "candidate", "screening", "2026-11-02", "baseline"),
        ev("B", "candidate", "selected", "2026-11-09", "observed", "2026-11-02"),
      ],
    })
    expect(m.reached(W2, st("candidate", "screening"))).toHaveLength(0) // already reached before baseline
    expect(m.reached(W2, st("candidate", "registered"))).toHaveLength(1)
    expect(m.reached(W2, st("candidate", "cv_shared"))).toHaveLength(1)
    expect(m.reached(W2, st("candidate", "selected"))).toHaveLength(1)
    expect(m.dataBasis(W2).basis).toBe("observed")
  })

  it("confirmed dates exported by the CRM are used even for stages covered by the baseline", () => {
    const m = engine({
      leads: [lead({ id: "C", enquiryDate: "2026-09-01", stageId: st("candidate", "interview").id })],
      events: [ev("C", "candidate", "interview", "2026-11-16", "baseline"), ev("C", "candidate", "cv_shared", "2026-11-04", "confirmed")],
    })
    expect(m.reached(W1, st("candidate", "cv_shared"))).toHaveLength(1)
    // No date for Contacted / Interview: unknown, not invented.
    expect(m.reached(W1, st("candidate", "contacted"))).toHaveLength(0)
    expect(m.reached(W3, st("candidate", "interview"))).toHaveLength(0)
    expect(m.dataBasis(W1).basis).toBe("confirmed")
  })

  it("lost leads are counted in the period they moved to a lost stage (dated events only)", () => {
    const m = engine({
      leads: [
        lead({ id: "X", stageId: st("candidate", "lost").id, nonConversionReason: "Salary mismatch" }),
        lead({ id: "Y", stageId: st("candidate", "lost").id }),
      ],
      events: [
        ev("X", "candidate", "lost", "2026-11-10", "observed", "2026-11-03"),
        ev("Y", "candidate", "lost", "2026-11-03", "baseline"),
      ],
    })
    expect(m.entered(W2, ["lost"]).map((l) => l.id)).toEqual(["X"])
    expect(m.entered(W1, ["lost"])).toHaveLength(0)
  })
})

describe("follow-up rule (frappe is_followable)", () => {
  const m = engine({
    today: "2026-11-20",
    leads: [
      lead({ id: "held", stageId: st("candidate", "on_hold").id, nextFollowUp: "2026-11-10" }),
      lead({ id: "lost", stageId: st("candidate", "lost").id, nextFollowUp: "2026-11-10" }),
      lead({ id: "won", stageId: st("candidate", "joined").id, nextFollowUp: "2026-11-10" }),
      lead({ id: "active", stageId: st("candidate", "contacted").id, nextFollowUp: "2026-11-11" }),
      lead({ id: "future", stageId: st("candidate", "contacted").id, nextFollowUp: "2026-11-25" }),
    ],
  })
  it("overdue includes On Hold but never won or lost leads", () => {
    expect(new Set(m.followUpsOverdue(W3).map((l) => l.id))).toEqual(new Set(["held", "active"]))
  })
  it("open pipeline excludes On Hold", () => {
    expect(
      m
        .openLeads()
        .map((l) => l.id)
        .sort(),
    ).toEqual(["active", "future"])
  })
})

describe("money rules", () => {
  const m = engine({
    income: [
      {
        id: "E1",
        type: "employer",
        status: "partly_paid",
        amount: 1000,
        currency: "AED",
        incomeDate: "2026-11-01",
        invoiceDate: "2026-11-02",
        relatedLeadId: null,
      },
      {
        id: "E2",
        type: "employer",
        status: "expected",
        amount: 50000,
        currency: "INR",
        incomeDate: "2026-11-05",
        invoiceDate: null,
        relatedLeadId: null,
      },
      {
        id: "E3",
        type: "hr_service",
        status: "paid",
        amount: 20000,
        currency: "INR",
        incomeDate: "2026-10-01",
        invoiceDate: "2026-10-05",
        relatedLeadId: null,
      },
      {
        id: "E4",
        type: "candidate",
        status: "cancelled",
        amount: 999,
        currency: "INR",
        incomeDate: "2026-11-01",
        invoiceDate: "2026-11-01",
        relatedLeadId: null,
      },
    ],
    payments: [
      { entryId: "E1", date: "2026-11-03", amount: 400, currency: "AED" },
      { entryId: "E3", date: "2026-10-20", amount: 15000, currency: "INR" },
      { entryId: "E3", date: "2026-11-04", amount: 5000, currency: "INR" },
      { entryId: "E4", date: "2026-11-04", amount: 999, currency: "INR" },
    ],
    targets: [
      { periodType: "month", periodStart: "2026-11-01", incomeType: "employer", amount: 10000, currency: "INR" },
      { periodType: "month", periodStart: "2026-11-01", incomeType: "hr_service", amount: 10000, currency: "INR" },
      { periodType: "quarter", periodStart: "2026-10-01", incomeType: "hr_service", amount: 99999, currency: "INR" },
      { periodType: "quarter", periodStart: "2026-10-01", incomeType: "candidate", amount: 3000, currency: "INR" },
    ],
  })
  const NOV = { from: "2026-11-01", to: "2026-11-30" }
  it("collected = payments by payment date, per currency, never expected/invoiced amounts (frappe test_income_status_and_currency_rules)", () => {
    expect(m.collected(W1, "employer", "AED")).toBe(400)
    expect(m.collected(W1, "employer", "INR")).toBe(0)
    expect(m.collected(NOV, null, "INR")).toBe(5000) // cancelled E4 ignored; E2 expected not collected
    expect(m.collected({ from: "2026-10-01", to: "2026-10-31" }, "hr_service", "INR")).toBe(15000)
    expect(m.byStatus("expected", NOV, null, "INR")).toBe(50000)
  })
  it("outstanding = invoiced minus payments up to the date", () => {
    expect(m.outstanding("2026-11-30", null, "AED")).toBe(600)
    expect(m.outstanding("2026-10-31", "hr_service", "INR")).toBe(5000)
    expect(m.outstanding("2026-11-30", "hr_service", "INR")).toBe(0)
  })
  it("currencies are not combined without a verified rate", () => {
    const c = m.combined({ INR: 5000, AED: 400 }, "2026-11-30")
    expect(c.total).toBeNull()
    expect(c.note).toContain("AED")
    const unverified = engine({
      fxRates: [{ from: "AED", to: "INR", rate: 22.7, effectiveFrom: "2026-01-01", verified: false, source: "guess" }],
    })
    expect(unverified.combined({ AED: 10 }, "2026-11-30").total).toBeNull()
    const verified = engine({
      fxRates: [{ from: "AED", to: "INR", rate: 22, effectiveFrom: "2026-01-01", verified: true, source: "Bank rate" }],
    })
    expect(verified.combined({ INR: 100, AED: 10 }, "2026-11-30").total).toBe(320) // frappe golden: 100 + 10 × 22
    expect(verified.combined({ AED: 10 }, "2025-12-31").total).toBeNull() // rate not yet effective
  })
  it("targets: monthly first; quarter/year only where no monthly target exists", () => {
    expect(m.target(NOV, "employer", "INR")).toBe(10000)
    expect(m.target(NOV, "hr_service", "INR")).toBe(10000)
    expect(m.target({ from: "2026-10-01", to: "2026-12-31" }, "candidate", "INR")).toBe(3000)
    // Q4 candidate target (3000 over 92 days) contributes November's 30 days: 978.26. (Before 21 Nov 2026 this month
    // wrongly got 0 because only the quarter's first month counted.)
    expect(m.target(NOV, "candidate", "INR")).toBe(978.26)
    expect(m.target(NOV, null, "INR")).toBe(20978.26)
  })
  it("targets are prorated by days: a week, a week across a month boundary, a single day", () => {
    expect(m.target({ from: "2026-11-02", to: "2026-11-08" }, "employer", "INR")).toBe(2333.33) // 10000 × 7/30
    expect(m.target({ from: "2026-10-29", to: "2026-11-04" }, "employer", "INR")).toBe(1333.33) // only Nov 1-4 has a month target
    expect(m.target({ from: "2026-11-15", to: "2026-11-15" }, "hr_service", "INR")).toBe(333.33)
    expect(m.target({ from: "2026-10-01", to: "2026-10-31" }, "hr_service", "INR")).toBe(33695.32) // 99999 × 31/92 (no Oct month target)
    expect(m.target({ from: "2027-01-01", to: "2027-01-31" }, "employer", "INR")).toBe(0)
  })
})

describe("report builders use the same engine numbers", () => {
  const m = engine({
    today: "2026-11-30",
    leads: [
      lead({ id: "G1", platform: "google", enquiryDate: "2026-11-03", stageId: st("candidate", "contacted").id }),
      lead({ id: "M1", platform: "meta", enquiryDate: "2026-11-04", stageId: st("candidate", "joined").id }),
      lead({
        id: "E1",
        type: "employer",
        platform: "meta",
        enquiryDate: "2026-11-05",
        positionsRequired: 4,
        stageId: st("employer", "fee_discussion").id,
      }),
      lead({
        id: "H1",
        type: "hr_service",
        platform: "other",
        enquiryDate: "2026-11-06",
        serviceType: "Payroll Management",
        stageId: st("hr_service", "converted").id,
      }),
    ],
    events: [
      ev("G1", "candidate", "contacted", "2026-11-04"),
      ev("M1", "candidate", "joined", "2026-11-07"),
      ev("E1", "employer", "fee_discussion", "2026-11-06"),
      ev("H1", "hr_service", "converted", "2026-11-08"),
    ],
  })
  it("weekly sections by platform", () => {
    const w = weekly(m, W1)
    const cand = w.sections.find((s) => s.id === "candidate")!
    expect(cand.rows[0]).toMatchObject({ label: "Total enquiries", google: 1, meta: 1, other: 0, total: 2 })
    expect(cand.rows.find((r) => r.label === "Contacted")).toMatchObject({ google: 1, meta: 1, total: 2 })
    expect(cand.rows.find((r) => r.label === "Joining")).toMatchObject({ meta: 1, total: 1 })
    const emp = w.sections.find((s) => s.id === "employer")!
    expect(emp.rows.find((r) => r.label.startsWith("Positions required"))?.total).toBe(4)
  })
  it("funnel percentages and dashboard KPIs agree", () => {
    const f = funnel(m, W1, "candidate")
    expect(f.enquiries.total).toBe(2)
    expect(f.rows.find((r) => r.key === "contacted")?.pctOfEnquiries).toBe(100)
    const d = dashboard(m, W1)
    expect(d.kpis.candidateEnquiries.value).toBe(2)
    expect(d.kpis.candidatesJoined.value).toBe(1)
    expect(d.kpis.conversionRate.value).toBe(50) // 2 won (M1, H1) / 4 enquiries
    expect(d.services[0]).toMatchObject({ service: "Payroll Management", enquiries: 1, converted: 1 })
  })
  it("monthly report: current vs previous and change", () => {
    const r = monthly(m, "2026-11-15")
    const total = r.rows.find((x) => x.label === "Total enquiries")!
    expect(total).toMatchObject({ current: 4, previous: 0, change: 4, changePct: null, ytd: 4 })
  })
  it("platform summary agrees with the dashboard, weekly and monthly numbers", () => {
    const s = platformSummary(m, W1)
    const by = Object.fromEntries(s.platforms.map((p) => [p.platform, p]))
    expect(by.google.enquiries).toEqual({ value: 1, previous: 0 })
    expect(by.meta.enquiries).toEqual({ value: 2, previous: 0 })
    expect(by.other.enquiries).toEqual({ value: 1, previous: 0 })
    expect(by.meta.converted.value).toBe(1) // M1 joined; E1 is not at the won stage
    expect(by.other.converted.value).toBe(1) // H1 converted
    expect(by.meta.conversionRate.value).toBe(50)
    expect(s.total).toMatchObject({ enquiries: { value: 4, previous: 0 }, converted: { value: 2, previous: 0 } })
    expect(s.otherShare).toBe(25)
    // Same numbers as the dashboard platform totals and conversions…
    const d = dashboard(m, W1)
    expect(s.platforms.map((p) => p.enquiries.value)).toEqual(d.platformTotals.map((p) => p.enquiries))
    expect(s.platforms.map((p) => p.converted.value)).toEqual(d.platformConversions.map((p) => p.converted))
    // …as the weekly "Total enquiries" platform cells…
    const totals = weekly(m, W1).sections.flatMap((x) =>
      x.kind === "platform" && x.rows[0]?.label === "Total enquiries" ? [x.rows[0]] : [],
    )
    for (const p of ["google", "meta", "other"] as const) expect(by[p].enquiries.value).toBe(totals.reduce((a, r) => a + (r[p] ?? 0), 0))
    // …and as the monthly Google / Meta rows for the same month.
    const month = monthly(m, "2026-11-15")
    const nov = platformSummary(m, { from: "2026-11-01", to: "2026-11-30" })
    const nb = Object.fromEntries(nov.platforms.map((p) => [p.platform, p]))
    expect(month.rows.find((x) => x.label === "Google enquiries")?.current).toBe(nb.google.enquiries.value)
    expect(month.rows.find((x) => x.label === "Meta enquiries")?.current).toBe(nb.meta.enquiries.value)
    expect(month.rows.find((x) => x.label === "Conversions from Meta")?.current).toBe(nb.meta.converted.value)
    // Previous period is the week before; overdue follow-ups match the follow-up section.
    const next = platformSummary(m, W2)
    expect(next.total.enquiries).toEqual({ value: 0, previous: 4 })
    expect(next.otherShare).toBeNull()
    const followups = weekly(m, W1)
      .sections.find((x) => x.id === "followups")!
      .rows.find((r) => r.label === "Overdue follow-ups")!
    for (const p of ["google", "meta", "other"] as const) expect(by[p].overdueFollowUps).toBe(followups[p] ?? 0)
  })
})
