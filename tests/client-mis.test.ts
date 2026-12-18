import { describe, expect, it } from "vitest"
import { DEFAULT_STAGES } from "@/lib/config/defaults"
import { HR_CONSULTATION_STATUSES, type LeadType } from "@/lib/domain"
import { checkLeadDates, LEAD_DATE_FIELDS, readLeadDates } from "@/lib/lead-milestones"
import {
  clientBlocks,
  clientDashboard,
  consultantSummary,
  employerPerformance,
  hrServiceStatus,
  paidAds,
  periodComparison,
  targetProgress,
} from "@/lib/reporting/client"
import { MisEngine, type EngineInput, type REvent, type RLead, type RStage } from "@/lib/reporting/engine"
import { clientSheets } from "@/lib/reporting/exports"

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
    enquiryDate: "2026-11-03",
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
const ev = (leadId: string, type: LeadType, key: string, date: string): REvent => ({
  leadId,
  stageId: st(type, key).id,
  source: "confirmed",
  date,
  observedFrom: null,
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
    today: "2026-12-05",
    lastImportDate: null,
    ...over,
  })
}
const NOV = { from: "2026-11-01", to: "2026-11-30" }
const OCT = { from: "2026-10-01", to: "2026-10-31" }

// 3 candidates (2 Google, 1 Meta; one Google joined), 1 candidate from a website, 2 employers (one Meta), 2 HR services.
const leads: RLead[] = [
  lead({ id: "C1", platform: "google", stageId: st("candidate", "joined").id }),
  lead({ id: "C2", platform: "google", stageId: st("candidate", "contacted").id }),
  lead({ id: "C3", platform: "meta", sourceName: "Meta Ads", stageId: st("candidate", "contacted").id }),
  lead({ id: "C4", platform: "other", sourceName: "Website" }),
  lead({
    id: "E1",
    type: "employer",
    platform: "meta",
    sourceName: "Meta Ads",
    stageId: st("employer", "proposal_sent").id,
    positionsRequired: 5,
    recruitmentStatus: "3 in progress",
    placementStatus: "1 placed",
  }),
  lead({ id: "E2", type: "employer", platform: "google", stageId: st("employer", "new_enquiry").id, positionsRequired: 2 }),
  lead({
    id: "H1",
    type: "hr_service",
    platform: "google",
    stageId: st("hr_service", "converted").id,
    consultationStatus: "Completed",
    proposalAgreementStatus: "Agreement signed",
    followUpStatus: "Completed",
    conversionStatus: "Converted",
  }),
  lead({
    id: "H2",
    type: "hr_service",
    platform: "meta",
    sourceName: "Meta Ads",
    stageId: st("hr_service", "follow_up").id,
    nextFollowUp: "2026-11-20",
    followUpStatus: "Pending",
  }),
]
const events: REvent[] = [
  ev("C1", "candidate", "contacted", "2026-11-04"),
  ev("C1", "candidate", "joined", "2026-11-25"),
  ev("C2", "candidate", "contacted", "2026-11-05"),
  ev("C3", "candidate", "contacted", "2026-11-06"),
  ev("E1", "employer", "proposal_sent", "2026-11-12"),
  ev("H1", "hr_service", "converted", "2026-11-18"),
]
const income = [
  {
    id: "I1",
    externalId: "I1",
    type: "candidate" as const,
    status: "paid" as const,
    amount: 1000,
    currency: "INR",
    incomeDate: "2026-11-10",
    invoiceDate: null,
    relatedLeadId: null,
  },
  {
    id: "I2",
    externalId: "I2",
    type: "employer" as const,
    status: "paid" as const,
    amount: 2000,
    currency: "INR",
    incomeDate: "2026-11-11",
    invoiceDate: null,
    relatedLeadId: null,
  },
  {
    id: "I3",
    externalId: "I3",
    type: "hr_service" as const,
    status: "partly_paid" as const,
    amount: 5000,
    currency: "INR",
    incomeDate: "2026-11-12",
    invoiceDate: null,
    relatedLeadId: null,
    consultantId: "u-priya",
  },
  {
    id: "I4",
    externalId: "I4",
    type: "hr_service" as const,
    status: "paid" as const,
    amount: 700,
    currency: "INR",
    incomeDate: "2026-11-13",
    invoiceDate: null,
    relatedLeadId: null,
    consultantId: "u-raj",
  },
]
const payments = [
  { entryId: "I1", date: "2026-11-12", amount: 1000, currency: "INR" },
  { entryId: "I2", date: "2026-11-14", amount: 2000, currency: "INR" },
  { entryId: "I3", date: "2026-11-20", amount: 1500, currency: "INR" },
  { entryId: "I4", date: "2026-10-30", amount: 700, currency: "INR" }, // paid in October
]
const targets = [
  {
    periodType: "month" as const,
    periodStart: "2026-11-01",
    incomeType: "candidate" as const,
    amount: 4000,
    currency: "INR",
    shortfallReason: "Fewer joinings than planned",
    improvementSuggestion: "Shortlist faster",
  },
  { periodType: "month" as const, periodStart: "2026-11-01", incomeType: "hr_service" as const, amount: 1000, currency: "INR" },
]
const m = engine({ leads, events, income, payments, targets })

describe("Paid Ads: Google Ads and Meta Ads share one lead structure", () => {
  const p = paidAds(m, NOV)
  const [g, me] = p.platforms
  it("Google Ads: 2 candidates + 1 employer + 1 HR service; Meta Ads: 1 candidate + 1 employer + 1 HR service", () => {
    expect([g.label, me.label]).toEqual(["Google Ads", "Meta Ads"])
    expect(g.types.map((t) => t.enquiries)).toEqual([2, 1, 1])
    expect(me.types.map((t) => t.enquiries)).toEqual([1, 1, 1])
    expect(p.paidEnquiries).toBe(7)
    expect(p.otherEnquiries).toBe(1)
    expect(p.totalEnquiries).toBe(8)
  })
  it("conversions use the won stage per platform and never double count", () => {
    expect(g.converted).toBe(2) // C1 joined, H1 converted
    expect(me.converted).toBe(0)
    expect(g.conversionRate).toBe(50)
  })
  it("stage-wise counts are filtered by platform", () => {
    const contacted = (pl: typeof g) => pl.types[0].stages.find((s) => s.label === "Contacted")!.total
    expect(contacted(g)).toBe(2)
    expect(contacted(me)).toBe(1)
  })
})

describe("Employer and HR service summaries", () => {
  it("sums the positions employers stated; unstated positions are not invented", () => {
    const e = employerPerformance(m, NOV)
    expect(e.positionsRequired).toBe(7)
    expect(e.recruitmentStatus.find((x) => x.label === "3 in progress")?.count).toBe(1)
    expect(e.recruitmentStatus.find((x) => x.label === "Not recorded")?.count).toBe(1)
    expect(e.employers[0].name).toBe("E1")
  })
  it("counts the structured HR statuses and follow-ups", () => {
    const h = hrServiceStatus(m, NOV)
    expect(h.enquiries).toBe(2)
    expect(h.converted).toBe(1)
    expect(h.conversionRate).toBe(50)
    expect(h.consultation.find((x) => x.label === "Completed")?.count).toBe(1)
    expect(h.consultation.find((x) => x.label === "Not recorded")?.count).toBe(1)
    expect(h.followUpsCompleted).toBe(1)
    expect(h.followUpsOverdue).toBe(1) // H2 due 20 Nov, still open on 30 Nov
    expect(h.followUps[0]).toMatchObject({ name: "H2", overdue: true, status: "Pending" })
  })
})

describe("income, targets and consultants (real numbers from payments, nothing invented)", () => {
  it("target progress compares collected in the target's own period; reasons are only what was entered", () => {
    const rows = targetProgress(m, NOV)
    const cand = rows.find((r) => r.incomeType === "candidate")!
    expect(cand).toMatchObject({
      target: 4000,
      collected: 1000,
      shortfall: 3000,
      achievement: 25,
      reason: "Fewer joinings than planned",
      suggestion: "Shortlist faster",
      closed: true,
    })
    const hr = rows.find((r) => r.incomeType === "hr_service")!
    expect(hr).toMatchObject({ target: 1000, collected: 1500, shortfall: 0, reason: null, suggestion: null })
  })
  it("a period that is still running is not 'closed'", () => {
    const open = engine({ targets, income, payments, today: "2026-11-20" })
    expect(targetProgress(open, NOV)[0].closed).toBe(false)
  })
  it("consultant summary uses assigned income by payment date and only budgets that were entered", () => {
    const budgets = [
      {
        consultantId: "u-priya",
        consultantName: "Priya",
        periodStart: "2026-11-01",
        currency: "INR",
        budget: 3000,
        feedback: "Need templates",
        suggestions: "Standard proposals",
      },
      {
        consultantId: "u-sam",
        consultantName: "Sam",
        periodStart: "2026-11-01",
        currency: "INR",
        budget: null,
        feedback: "Busy month",
        suggestions: null,
      },
    ]
    const rows = consultantSummary(m, budgets, NOV)
    const priya = rows.find((r) => r.consultantId === "u-priya")!
    expect(priya).toMatchObject({
      collected: 1500,
      budget: 3000,
      budgetUsedPct: 50,
      feedback: ["Need templates"],
      suggestions: ["Standard proposals"],
    })
    const sam = rows.find((r) => r.consultantId === "u-sam")!
    expect(sam).toMatchObject({ collected: 0, budget: null, budgetUsedPct: null })
    expect(rows.find((r) => r.consultantId === "u-raj")).toBeUndefined() // his payment was in October
    expect(consultantSummary(m, budgets, OCT).find((r) => r.consultantId === "u-raj")).toMatchObject({ collected: 700, budget: null })
  })
})

describe("period comparison, dashboard and exports are built from the same engine", () => {
  it("compares this month with the previous one", () => {
    const rows = periodComparison(m, NOV, OCT)
    const total = rows.find((r) => r.label === "Total enquiries")!
    expect(total).toMatchObject({ current: 8, previous: 0, change: 8 })
    const conv = rows.find((r) => r.label === "Total conversions")!
    expect(conv.current).toBe(2)
    const hrIncome = rows.find((r) => r.label === "HR service income (INR)")!
    expect(hrIncome).toMatchObject({ current: 1500, previous: 700 })
  })
  it("dashboard KPIs add up and income stays per currency", () => {
    const d = clientDashboard(m, NOV)
    expect(d.kpis).toMatchObject({ cand: 4, emp: 2, hr: 2, total: 8, paid: 7, converted: 2 })
    const inr = d.money.find((x) => x.currency === "INR")!
    expect(inr.collected).toBe(1000 + 2000 + 1500)
    expect(inr.recruitment.collected).toBe(3000)
    expect(inr.hr.collected).toBe(1500)
    expect(d.recent).toHaveLength(8)
    expect(d.recent[0].date >= d.recent[7].date).toBe(true)
  })
  it("export sheets carry the same figures", () => {
    const cb = clientBlocks(m, NOV, OCT, [])
    const sheets = clientSheets(cb, { current: "Nov", previous: "Oct" }, { targets: true })
    expect(sheets.map((s) => s.name)).toEqual([
      "Comparison",
      "Paid Ads",
      "HR service status",
      "Employer status",
      "Target shortfall",
      "Consultants",
    ])
    const paid = sheets.find((s) => s.name === "Paid Ads")!
    expect(paid.rows.filter((r) => r.stage === "Total enquiries").reduce((a, r) => a + Number(r.count), 0)).toBe(7)
  })
})

describe("manual milestone dates", () => {
  const today = "2026-11-30"
  it("lists the milestones of each lead type and reads only filled fields", () => {
    expect(LEAD_DATE_FIELDS.candidate.map((f) => f.key)).toEqual(["cv_shared_date", "interview_date", "selection_date", "joining_date"])
    const form = new Map([
      ["date_cv_shared_date", " 2026-11-05 "],
      ["date_interview_date", ""],
    ])
    expect(readLeadDates("candidate", (k) => form.get(k) ?? "")).toEqual({ cv_shared_date: "2026-11-05" })
  })
  it("every milestone date is the date field of a real pipeline stage, so it becomes confirmed stage history", () => {
    for (const t of ["candidate", "employer", "hr_service"] as LeadType[])
      for (const f of LEAD_DATE_FIELDS[t])
        expect(
          DEFAULT_STAGES[t].some((s) => s.dateField === f.key),
          `${t} ${f.key}`,
        ).toBe(true)
  })
  it("rejects invalid, pre-enquiry and future dates; accepts a correct one", () => {
    expect(checkLeadDates("candidate", { cv_shared_date: "2026-13-45" }, "2026-11-01", today)).toMatch(/not a valid date/)
    expect(checkLeadDates("candidate", { interview_date: "2026-10-31" }, "2026-11-01", today)).toMatch(/before the enquiry date/)
    expect(checkLeadDates("candidate", { joining_date: "2026-12-01" }, "2026-11-01", today)).toMatch(/future/)
    expect(
      checkLeadDates("candidate", { cv_shared_date: "2026-11-05" }, "2026-11-01", today, [{ label: "Stage change date", value: "" }]),
    ).toBeNull()
    expect(checkLeadDates("candidate", {}, "2026-11-01", today, [{ label: "Stage change date", value: "2026-12-30" }])).toMatch(
      /Stage change date/,
    )
  })
  it("HR consultation statuses are a fixed vocabulary", () => {
    expect(HR_CONSULTATION_STATUSES).toContain("Completed")
  })
})
