/**
 * Report builders for the recruitment-client MIS (Candidate / Employer / HR-service leads, Paid Ads, income, consultants).
 * Pure like the rest of the reporting layer: engine and plain rows in, plain JSON out. Every number is calculated from
 * the engine (leads, stage history, income, payments, targets); nothing here is typed in or estimated.
 */
import {
  addDays,
  addMonths,
  daysBetween,
  formatMonth,
  inRange,
  monthRange,
  monthsBetween,
  monthStart,
  type ISODate,
  type Range,
} from "@/lib/dates"
import {
  INCOME_TYPE_LABEL,
  LEAD_TYPES,
  LEAD_TYPE_LABEL,
  PAID_PLATFORMS,
  PAID_PLATFORM_LABEL,
  type IncomeType,
  type LeadType,
} from "@/lib/domain"
import { pct, type MisEngine, type RLead, type RTarget } from "./engine"
import { bucketRanges, change, funnel, previousRange, type Fmt, type RateBasis } from "./reports"

const INCOME_TYPES: IncomeType[] = ["candidate", "employer", "hr_service"]

/** Conversions = leads that first reached their won stage (or later) in the range, summed over the lead types. */
export function conversions(m: MisEngine, r: Range, platform: "google" | "meta" | null = null, type?: LeadType) {
  const types: readonly LeadType[] = type ? [type] : LEAD_TYPES
  return types.reduce<number>((a, t) => a + (m.wonStage(t) ? m.reached(r, m.wonStage(t)!, { platform }).length : 0), 0)
}

/** The conversions a conversion rate counts (see RateBasis). */
const ratedConversions = (m: MisEngine, r: Range, basis: RateBasis, platform: "google" | "meta" | null = null, type?: LeadType) =>
  basis === "same-week" ? m.convertedEnquiries(r, { platform, type }).length : conversions(m, r, platform, type)

/** Paid Ads platform filter of the Weekly / Monthly MIS (`?ads=google|meta`); anything else means both platforms. */
export type AdsFilter = "google" | "meta" | null
export function parseAdsFilter(v: string | null | undefined): AdsFilter {
  return v === "google" || v === "meta" ? v : null
}

// ───────────────────────────── Paid Ads (Google Ads and Meta Ads share one lead structure)
export function paidAds(m: MisEngine, r: Range, prev: Range = previousRange(r), basis: RateBasis = "period") {
  const platforms = PAID_PLATFORMS.map((pl) => {
    const types = LEAD_TYPES.map((t) => {
      const f = funnel(m, r, t, { platform: pl })
      const converted = conversions(m, r, pl, t)
      return {
        type: t,
        label: LEAD_TYPE_LABEL[t],
        enquiries: f.enquiries.total,
        converted,
        conversionRate: pct(ratedConversions(m, r, basis, pl, t), f.enquiries.total),
        stages: f.rows.map((row) => ({ key: row.key, label: row.label, total: row.total, pctOfEnquiries: row.pctOfEnquiries })),
      }
    })
    const enquiries = types.reduce((a, x) => a + x.enquiries, 0)
    const converted = types.reduce((a, x) => a + x.converted, 0)
    const ratedConverted = ratedConversions(m, r, basis, pl)
    return {
      platform: pl,
      label: PAID_PLATFORM_LABEL[pl],
      enquiries,
      previousEnquiries: m.enquiries(prev, { platform: pl }).length,
      converted,
      /** The conversions behind `conversionRate` (see RateBasis). */
      ratedConverted,
      conversionRate: pct(ratedConverted, enquiries),
      types,
    }
  })
  const paid = platforms.reduce((a, p) => a + p.enquiries, 0)
  const all = m.enquiries(r).length
  return {
    range: r,
    platforms,
    paidEnquiries: paid,
    previousPaidEnquiries: platforms.reduce((a, p) => a + p.previousEnquiries, 0),
    otherEnquiries: all - paid,
    totalEnquiries: all,
  }
}
export type PaidAds = ReturnType<typeof paidAds>

// ───────────────────────────── Employer leads
export function employerPerformance(m: MisEngine, r: Range) {
  const leads = m.enquiries(r, { type: "employer" })
  const count = (pick: (l: RLead) => string | null | undefined) => {
    const map = new Map<string, number>()
    for (const l of leads) {
      const v = pick(l)?.trim() || "Not recorded"
      map.set(v, (map.get(v) ?? 0) + 1)
    }
    return [...map].map(([label, n]) => ({ label, count: n })).sort((a, b) => b.count - a.count)
  }
  const placementStage = m.stagesOf("employer").find((s) => s.key === "placement") ?? m.wonStage("employer")
  return {
    enquiries: leads.length,
    positionsRequired: leads.reduce((a, l) => a + (l.positionsRequired ?? 0), 0),
    withPositions: leads.filter((l) => l.positionsRequired !== null).length,
    placements: placementStage ? m.reached(r, placementStage).length : 0,
    recruitmentStatus: count((l) => l.recruitmentStatus),
    placementStatus: count((l) => l.placementStatus),
    employers: leads
      .map((l) => ({
        id: l.id,
        name: l.name,
        positions: l.positionsRequired,
        stage: m.currentStage(l)?.label ?? "?",
        recruitmentStatus: l.recruitmentStatus ?? null,
        placementStatus: l.placementStatus ?? null,
      }))
      .sort((a, b) => (b.positions ?? 0) - (a.positions ?? 0))
      .slice(0, 10),
  }
}

// ───────────────────────────── HR services
export type HrFollowUpRow = {
  id: string
  name: string
  followUpDate: ISODate | null
  status: string | null
  stage: string
  overdue: boolean
}

export function hrServiceStatus(m: MisEngine, r: Range, basis: RateBasis = "period") {
  const leads = m.enquiries(r, { type: "hr_service" })
  const count = (pick: (l: RLead) => string | null | undefined) => {
    const map = new Map<string, number>()
    for (const l of leads) {
      const v = pick(l)?.trim() || "Not recorded"
      map.set(v, (map.get(v) ?? 0) + 1)
    }
    return [...map].map(([label, n]) => ({ label, count: n })).sort((a, b) => b.count - a.count)
  }
  // Overdue is a latest-data snapshot (date passed as of today), matching the Follow-ups page and lead lists;
  // using the selected period's end made the same lead overdue on one screen and not another.
  const ref = m.today
  const followable = new Set(m.followable({ type: "hr_service" }).map((l) => l.id))
  const followUps: HrFollowUpRow[] = m
    .followable({ type: "hr_service" })
    .filter((l) => !!l.nextFollowUp && (inRange(l.nextFollowUp, r) || l.nextFollowUp < ref))
    .map((l) => ({
      id: l.id,
      name: l.name,
      followUpDate: l.nextFollowUp,
      status: l.followUpStatus ?? null,
      stage: m.currentStage(l)?.label ?? "?",
      overdue: !!l.nextFollowUp && l.nextFollowUp < ref,
    }))
    .sort((a, b) => ((a.followUpDate ?? "") < (b.followUpDate ?? "") ? -1 : 1))
  const won = m.wonStage("hr_service")
  const converted = won ? m.reached(r, won).length : 0
  return {
    enquiries: leads.length,
    converted,
    conversionRate: pct(ratedConversions(m, r, basis, null, "hr_service"), leads.length),
    consultation: count((l) => l.consultationStatus),
    proposalAgreement: count((l) => l.proposalAgreementStatus),
    followUpStatus: count((l) => l.followUpStatus),
    conversion: count((l) => l.conversionStatus),
    followUpsDue: m.followUpsDue(r, { type: "hr_service" }).length,
    followUpsOverdue: m.followUpsOverdueNow({ type: "hr_service" }).length,
    followUpsCompleted: leads.filter((l) => l.followUpStatus === "Completed").length,
    followUps: followUps.slice(0, 15),
    activeFollowUps: followable.size,
  }
}
export type HrServiceStatus = ReturnType<typeof hrServiceStatus>

// ───────────────────────────── Targets: achievement, reasons and suggestions
function targetEnd(t: RTarget): ISODate {
  const months = t.periodType === "year" ? 12 : t.periodType === "quarter" ? 3 : 1
  return monthRange(addMonths(monthStart(t.periodStart), months - 1)).to
}

/** Every target whose period overlaps the range, with what was collected in its own period. */
export function targetProgress(m: MisEngine, r: Range) {
  return m.targets
    .filter((t) => t.periodStart <= r.to && targetEnd(t) >= r.from)
    .map((t) => {
      const period: Range = { from: t.periodStart, to: targetEnd(t) }
      const type = t.incomeType === "all" ? null : t.incomeType
      const collected = m.collected(period, type, t.currency)
      const shortfall = Math.max(t.amount - collected, 0)
      return {
        periodType: t.periodType,
        periodStart: t.periodStart,
        periodEnd: period.to,
        incomeType: t.incomeType,
        incomeLabel: INCOME_TYPE_LABEL[t.incomeType],
        currency: t.currency,
        target: t.amount,
        collected,
        shortfall,
        achievement: pct(collected, t.amount),
        reason: t.shortfallReason?.trim() || null,
        suggestion: t.improvementSuggestion?.trim() || null,
        // The period must be over before "not achieved" is a fair statement.
        closed: period.to < m.today,
      }
    })
    .sort((a, b) => (a.periodStart < b.periodStart ? 1 : a.periodStart > b.periodStart ? -1 : a.incomeType < b.incomeType ? -1 : 1))
}
export type TargetProgressRow = ReturnType<typeof targetProgress>[number]

// ───────────────────────────── Consultants (real users): assigned income, hand-entered budget and feedback
export type ConsultantBudgetInput = {
  consultantId: string
  consultantName: string
  periodStart: ISODate
  currency: string
  budget: number | null
  feedback: string | null
  suggestions: string | null
}

export function consultantSummary(m: MisEngine, budgets: ConsultantBudgetInput[], r: Range) {
  const inPeriod = budgets.filter((b) => inRange(b.periodStart, r))
  const names = new Map(budgets.map((b) => [b.consultantId, b.consultantName]))
  // HR-service income only: candidate and employer income are never credited to a consultant.
  const income = m.income.filter((i) => !!i.consultantId && i.type === "hr_service" && i.status !== "cancelled")
  const paidInRange = new Set<string>()
  for (const i of income) if (m.paymentsOf(i.id).some((p) => inRange(p.date, r))) paidInRange.add(i.consultantId!)
  const ids = new Set<string>([...inPeriod.map((b) => b.consultantId), ...paidInRange])
  const rows = [...ids].flatMap((id) =>
    m.currencies().flatMap((currency) => {
      const mine = inPeriod.filter((b) => b.consultantId === id && b.currency === currency)
      const collected = m.collected(r, "hr_service", currency, (i) => i.consultantId === id)
      if (!mine.length && !collected) return []
      const budgetSet = mine.filter((b) => b.budget !== null)
      const budget = budgetSet.length ? Math.round(budgetSet.reduce((a, b) => a + (b.budget ?? 0), 0) * 100) / 100 : null
      return [
        {
          consultantId: id,
          consultant: names.get(id) ?? "Consultant",
          currency,
          collected,
          budget,
          // Budget use is only meaningful where a budget was entered; never guessed otherwise.
          budgetUsedPct: budget ? pct(collected, budget) : null,
          feedback: mine.map((b) => b.feedback).filter(Boolean) as string[],
          suggestions: mine.map((b) => b.suggestions).filter(Boolean) as string[],
        },
      ]
    }),
  )
  return rows.sort((a, b) => a.consultant.localeCompare(b.consultant) || a.currency.localeCompare(b.currency))
}
export type ConsultantRow = ReturnType<typeof consultantSummary>[number]

// ───────────────────────────── Period comparison (Weekly / Monthly MIS)
export type ComparisonRow = {
  label: string
  fmt: Fmt
  indent?: number
  header?: boolean
  current: number | null
  previous: number | null
  change: number | null
  changePct: number | null
}

/** This period against the one before it, built from the same engine calls as everything else (no separate maths). */
export function periodComparison(m: MisEngine, r: Range, prev: Range, basis: RateBasis = "period"): ComparisonRow[] {
  const rows: ComparisonRow[] = []
  const add = (label: string, fn: (rr: Range) => number | null, fmt: Fmt = "int", indent = 0) => {
    const c = fn(r)
    const p = fn(prev)
    rows.push({ label, fmt, indent, current: c, previous: p, ...change(c, p) })
  }
  for (const t of LEAD_TYPES) add(`${LEAD_TYPE_LABEL[t]} enquiries`, (rr) => m.enquiries(rr, { type: t }).length)
  add("Total enquiries", (rr) => m.enquiries(rr).length)
  for (const pl of PAID_PLATFORMS) add(`${PAID_PLATFORM_LABEL[pl]} enquiries`, (rr) => m.enquiries(rr, { platform: pl }).length, "int", 1)
  for (const t of LEAD_TYPES) add(`${LEAD_TYPE_LABEL[t]} conversions`, (rr) => conversions(m, rr, null, t))
  add("Total conversions", (rr) => conversions(m, rr))
  add("Overall conversion rate %", (rr) => pct(ratedConversions(m, rr, basis), m.enquiries(rr).length), "pct")
  for (const cur of m.currencies()) {
    add(`Candidate income (${cur})`, (rr) => m.collected(rr, "candidate", cur), "money")
    add(`Employer income (${cur})`, (rr) => m.collected(rr, "employer", cur), "money")
    add(`HR service income (${cur})`, (rr) => m.collected(rr, "hr_service", cur), "money")
    add(`Total income collected (${cur})`, (rr) => m.collected(rr, null, cur), "money")
  }
  return rows
}

/** Everything the client Weekly / Monthly MIS adds on top of the stage tables. */
export function clientBlocks(m: MisEngine, r: Range, prev: Range, budgets: ConsultantBudgetInput[] = [], basis: RateBasis = "period") {
  return {
    comparison: periodComparison(m, r, prev, basis),
    paid: paidAds(m, r, prev, basis),
    hr: hrServiceStatus(m, r, basis),
    employers: employerPerformance(m, r),
    targets: targetProgress(m, r),
    consultants: consultantSummary(m, budgets, r),
  }
}
export type ClientBlocks = ReturnType<typeof clientBlocks>

// ───────────────────────────── Client dashboard
export function clientDashboard(m: MisEngine, r: Range) {
  const prev = previousRange(r)
  const snap = (rr: Range) => {
    const cand = m.enquiries(rr, { type: "candidate" }).length
    const emp = m.enquiries(rr, { type: "employer" }).length
    const hr = m.enquiries(rr, { type: "hr_service" }).length
    return {
      cand,
      emp,
      hr,
      total: cand + emp + hr,
      paid: PAID_PLATFORMS.reduce((a, p) => a + m.enquiries(rr, { platform: p }).length, 0),
      converted: conversions(m, rr),
    }
  }
  const c = snap(r)
  const p = snap(prev)
  const money = m.currencies().map((currency) => {
    const by = (type: IncomeType) => ({ collected: m.collected(r, type, currency), target: m.target(r, type, currency) })
    const candidate = by("candidate"),
      employer = by("employer"),
      hr = by("hr_service")
    const collected = m.collected(r, null, currency)
    const target = m.target(r, null, currency)
    return {
      currency,
      collected,
      previousCollected: m.collected(prev, null, currency),
      target,
      achievement: pct(collected, target),
      recruitment: {
        collected: Math.round((candidate.collected + employer.collected) * 100) / 100,
        target: Math.round((candidate.target + employer.target) * 100) / 100,
        candidate,
        employer,
      },
      hr,
    }
  })
  // Monthly income vs target, covering the selected range (at least ~6 months of context), per currency and income type.
  const incomeTrend = monthsBetween(daysBetween(r.from, r.to) < 150 ? addDays(r.to, -155) : r.from, r.to).map((ms) => {
    const mr = monthRange(ms)
    const row: Record<string, number | string> = { label: formatMonth(ms) }
    for (const cur of m.currencies()) {
      row[`collected_${cur}`] = m.collected(mr, null, cur)
      row[`target_${cur}`] = m.target(mr, null, cur)
      for (const ty of INCOME_TYPES) row[`${ty}_${cur}`] = m.collected(mr, ty, cur)
    }
    return row
  })
  // Enquiries per week (or month for long ranges): by lead type, and Google Ads against Meta Ads.
  const buckets = bucketRanges(r, m.settings.weekStartDay)
  const enquiryTrend = buckets.map((b) => ({
    label: b.label,
    candidate: m.enquiries(b.range, { type: "candidate" }).length,
    employer: m.enquiries(b.range, { type: "employer" }).length,
    hr_service: m.enquiries(b.range, { type: "hr_service" }).length,
  }))
  const paidTrend = buckets.map((b) => ({
    label: b.label,
    google: m.enquiries(b.range, { platform: "google" }).length,
    meta: m.enquiries(b.range, { platform: "meta" }).length,
  }))
  const recent = m.leads
    .filter((l) => inRange(l.enquiryDate, r))
    .sort((a, b) => (a.enquiryDate < b.enquiryDate ? 1 : a.enquiryDate > b.enquiryDate ? -1 : a.id < b.id ? -1 : 1))
    .slice(0, 10)
    .map((l) => ({
      id: l.id,
      type: l.type,
      typeLabel: LEAD_TYPE_LABEL[l.type],
      name: l.name,
      date: l.enquiryDate,
      platform: l.platform,
      source: l.sourceName,
      stage: m.currentStage(l)?.label ?? "?",
    }))
  return {
    range: r,
    previous: prev,
    kpis: { ...c, previous: p, followUps: { due: m.followUpsDue(r).length, overdue: m.followUpsOverdueNow().length } },
    funnels: { candidate: funnel(m, r, "candidate"), employer: funnel(m, r, "employer"), hr_service: funnel(m, r, "hr_service") },
    employers: employerPerformance(m, r),
    hr: hrServiceStatus(m, r),
    paid: paidAds(m, r, prev),
    money,
    incomeTrend,
    enquiryTrend,
    paidTrend,
    targets: targetProgress(m, r),
    recent,
    hasData: m.leads.length > 0 || m.income.length > 0 || m.targets.length > 0,
    baseCurrency: m.settings.baseCurrency,
    incomeTypes: INCOME_TYPES,
  }
}
export type ClientDashboard = ReturnType<typeof clientDashboard>
