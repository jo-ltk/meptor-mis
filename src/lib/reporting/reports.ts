/**
 * Report builders. Every screen, chart and export reads from these functions so the figures are
 * identical everywhere. Pure (engine in, plain JSON out).
 */
import {
  addDays,
  daysBetween,
  fiscalYearStart,
  formatMonth,
  formatDayTick,
  monthRange,
  monthsBetween,
  previousMonth,
  quarterRange,
  weeksBetween,
  type ISODate,
  type Range,
} from "@/lib/dates"
import {
  INCOME_TYPE_LABEL,
  LEAD_TYPE_LABEL,
  LEAD_TYPES,
  PLATFORMS,
  PLATFORM_LABEL,
  type IncomeType,
  type LeadType,
  type Platform,
} from "@/lib/domain"
import { MisEngine, pct, type RLead, type RStage } from "./engine"

/** An engine never changes and is shared between requests (load.ts), so the same figures for the same period are worked out once. Read only. */
function oncePerEngine<A extends unknown[], T>(fn: (m: MisEngine, ...args: A) => T): (m: MisEngine, ...args: A) => T {
  const done = new WeakMap<MisEngine, Map<string, T>>()
  return (m, ...args) => {
    const known = done.get(m) ?? new Map<string, T>()
    done.set(m, known)
    const key = JSON.stringify(args)
    if (!known.has(key)) known.set(key, fn(m, ...args))
    return known.get(key)!
  }
}

export type Fmt = "int" | "money" | "pct" | "text"

// ───────────────────────────── helpers
/** The period before: a whole calendar month compares with the month before it, anything else with as many days before it. */
export function previousRange(r: Range): Range {
  const month = monthRange(r.from)
  if (r.from === month.from && r.to === month.to) return previousMonth(r.from)
  const len = daysBetween(r.from, r.to) + 1
  return { from: addDays(r.from, -len), to: addDays(r.from, -1) }
}

export function change(cur: number | null, prev: number | null) {
  if (cur === null || prev === null) return { change: null, changePct: null }
  return { change: Math.round((cur - prev) * 100) / 100, changePct: pct(cur - prev, prev) }
}

const INCOME_TYPES: IncomeType[] = ["candidate", "employer", "hr_service"]

// ───────────────────────────── funnels
export type FunnelRow = {
  stageId: number
  key: string
  label: string
  rank: number
  total: number
  google: number
  meta: number
  other: number
  pctOfEnquiries: number | null
  pctOfPrevious: number | null
}

/**
 * Cohort funnel: of the enquiries dated in the period, how many had reached each stage by the period end.
 * (Weekly/Monthly stage rows keep the reached-in-period rule; a funnel must be one cohort, otherwise a later
 * stage can exceed an earlier one and percentages pass 100%.) A lead counts for a prefix of the stages only:
 * it stops at the first stage it had not reached by the period end, so rows are monotonic and every
 * percentage is at most 100. Baseline history (reached, date unknown) counts as reached — those leads were
 * already at that stage when first imported, and excluding them zeroed imported funnels.
 */
export function funnel(m: MisEngine, r: Range, type: LeadType, opts: { platform?: Platform | null; allStages?: boolean } = {}) {
  const f = { type, platform: opts.platform ?? null }
  const enquiries = m.enquiries(r, f)
  const byP = (p: Platform) => m.enquiries(r, { type, platform: p }).length
  const stages = (opts.allStages ? m.stagesOf(type, { pipelineOnly: true }) : m.reportStages(type))
    .filter((s) => (s.rank ?? 0) > 1)
    .sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0))
  const counts = stages.map(() => ({ total: 0, google: 0, meta: 0, other: 0 }))
  for (const lead of enquiries) {
    const reach = m.firstReach.get(lead.id)
    for (let i = 0; i < stages.length; i++) {
      const date = reach?.get(stages[i].rank!)
      if (date === undefined || (date !== null && date > r.to)) break
      counts[i].total++
      counts[i][lead.platform]++
    }
  }
  let prev = enquiries.length
  const rows: FunnelRow[] = stages.map((s, i) => {
    const c = counts[i]
    const row: FunnelRow = {
      stageId: s.id,
      key: s.key,
      label: s.reportLabel ?? s.label,
      rank: s.rank!,
      total: c.total,
      google: opts.platform && opts.platform !== "google" ? 0 : c.google,
      meta: opts.platform && opts.platform !== "meta" ? 0 : c.meta,
      other: opts.platform && opts.platform !== "other" ? 0 : c.other,
      pctOfEnquiries: pct(c.total, enquiries.length),
      pctOfPrevious: pct(c.total, prev),
    }
    prev = c.total
    return row
  })
  const lost = m.entered(r, ["lost"], f).length
  return {
    type,
    enquiries: { total: enquiries.length, google: byP("google"), meta: byP("meta"), other: byP("other") },
    rows,
    lost,
    open: m.openLeads(f).length,
    basis: m.dataBasis(r, type),
  }
}
// ───────────────────────────── dashboard
export function bucketRanges(r: Range, weekStartDay: number): { label: string; range: Range }[] {
  const days = daysBetween(r.from, r.to) + 1
  if (days <= 70) {
    return weeksBetween(r.from, r.to, weekStartDay).map((w) => ({
      label: formatDayTick(w.from),
      range: { from: w.from < r.from ? r.from : w.from, to: w.to > r.to ? r.to : w.to },
    }))
  }
  return monthsBetween(r.from, r.to).map((ms) => {
    const mr = monthRange(ms)
    return { label: formatMonth(ms), range: { from: mr.from < r.from ? r.from : mr.from, to: mr.to > r.to ? r.to : mr.to } }
  })
}

export type MoneyByCurrency = { currency: string; collected: number; target: number; achievement: number | null; outstanding: number }

/** Recruitment and HR services money of a period, one row per currency (never combined). */
export function moneyByCurrency(m: MisEngine, r: Range): MoneyByCurrency[] {
  return m.currencies().map((currency) => {
    const collected = m.collected(r, null, currency)
    const target = m.target(r, null, currency)
    return { currency, collected, target, achievement: pct(collected, target), outstanding: m.outstanding(m.refDate(r), null, currency) }
  })
}

/**
 * Dashboard headline figures (KPIs, money). Cheap: used by every dashboard render. The charts are a separate
 * `dashboardCharts()` so a hidden "Charts and analysis" widget costs nothing; `dashboard()` returns both, unchanged.
 */
export const dashboardSummary = oncePerEngine(function dashboardSummary(m: MisEngine, r: Range) {
  const prev = previousRange(r)
  const count = (rr: Range) => {
    const cand = m.enquiries(rr, { type: "candidate" }).length
    const emp = m.enquiries(rr, { type: "employer" }).length
    const hr = m.enquiries(rr, { type: "hr_service" }).length
    const joined = m.wonStage("candidate") ? m.reached(rr, m.wonStage("candidate")).length : 0
    const placementStage = m.stagesOf("employer").find((s) => s.key === "placement") ?? m.wonStage("employer")
    const placements = placementStage ? m.reached(rr, placementStage).length : 0
    const won = LEAD_TYPES.reduce((a, t) => a + (m.wonStage(t) ? m.reached(rr, m.wonStage(t)).length : 0), 0)
    return { cand, emp, hr, joined, placements, won, total: cand + emp + hr }
  }
  const c = count(r)
  const p = count(prev)
  const money = moneyByCurrency(m, r)
  const moneyPrev = m.currencies().map((cur) => ({ currency: cur, collected: m.collected(prev, null, cur) }))
  const platformTotals = PLATFORMS.map((pl) => ({
    platform: pl,
    label: PLATFORM_LABEL[pl],
    enquiries: m.enquiries(r, { platform: pl }).length,
  }))
  return {
    range: r,
    previous: prev,
    kpis: {
      candidateEnquiries: { value: c.cand, previous: p.cand },
      employerEnquiries: { value: c.emp, previous: p.emp },
      hrEnquiries: { value: c.hr, previous: p.hr },
      candidatesJoined: { value: c.joined, previous: p.joined },
      employerPlacements: { value: c.placements, previous: p.placements },
      conversionRate: { value: pct(c.won, c.total), previous: pct(p.won, p.total) },
    },
    money,
    moneyPrev,
    platformTotals,
    currencies: m.currencies(),
    baseCurrency: m.settings.baseCurrency,
    basis: m.dataBasis(r),
    hasData: m.leads.length > 0 || m.income.length > 0 || m.targets.length > 0,
  }
})
/** The "Charts and analysis" widget: trends, funnels, source conversion and monthly income. */
export const dashboardCharts = oncePerEngine(function dashboardCharts(m: MisEngine, r: Range) {
  const prev = previousRange(r)
  const buckets = bucketRanges(r, m.settings.weekStartDay)
  const enquiryTrend = buckets.map((b) => ({
    label: b.label,
    candidate: m.enquiries(b.range, { type: "candidate" }).length,
    employer: m.enquiries(b.range, { type: "employer" }).length,
    hr_service: m.enquiries(b.range, { type: "hr_service" }).length,
  }))
  const platformTrend = buckets.map((b) => ({
    label: b.label,
    google: m.enquiries(b.range, { platform: "google" }).length,
    meta: m.enquiries(b.range, { platform: "meta" }).length,
    other: m.enquiries(b.range, { platform: "other" }).length,
  }))
  const platformByType = LEAD_TYPES.map((t) => ({
    type: LEAD_TYPE_LABEL[t],
    google: m.enquiries(r, { type: t, platform: "google" }).length,
    meta: m.enquiries(r, { type: t, platform: "meta" }).length,
    other: m.enquiries(r, { type: t, platform: "other" }).length,
  }))
  // Total enquiries per bucket against the matching bucket of the previous period (aligned by position).
  const prevBuckets = bucketRanges(prev, m.settings.weekStartDay)
  const compareTrend = buckets.map((b, i) => ({
    label: b.label,
    current: m.enquiries(b.range).length,
    previous: prevBuckets[i] ? m.enquiries(prevBuckets[i].range).length : 0,
  }))
  const platformConversions = PLATFORMS.map((pl) => ({
    key: pl,
    platform: PLATFORM_LABEL[pl],
    enquiries: m.enquiries(r, { platform: pl }).length,
    converted: LEAD_TYPES.reduce((a, t) => a + (m.wonStage(t) ? m.reached(r, m.wonStage(t), { platform: pl }).length : 0), 0),
  }))

  const services = hrServicePerformance(m, r)

  const incomeTrend = incomeTrendMonths(r).map((mr) => {
    const row: Record<string, number | string> = { label: formatMonth(mr.from) }
    for (const cur of m.currencies()) {
      row[`collected_${cur}`] = m.collected(mr, null, cur)
      row[`target_${cur}`] = m.target(mr, null, cur)
      for (const t of INCOME_TYPES) row[`${t}_${cur}`] = m.collected(mr, t, cur)
    }
    return row
  })

  return {
    enquiryTrend,
    platformTrend,
    compareTrend,
    platformByType,
    platformConversions,
    candidateFunnel: funnel(m, r, "candidate"),
    employerFunnel: funnel(m, r, "employer"),
    hrFunnel: funnel(m, r, "hr_service"),
    services,
    incomeTrend,
  }
})

/** Months of the income trend: always monthly, covering the selected range (at least 6 months for context). */
export const incomeTrendMonths = (r: Range): Range[] =>
  monthsBetween(daysBetween(r.from, r.to) < 150 ? addDays(r.to, -155) : r.from, r.to).map((ms) => monthRange(ms))

/**
 * Business Development payments for the dashboard's Income tab: `bd_<currency>` per month next to the recruitment and HR income types, and
 * the period's combined total per currency (INCOME_BASIS.all), so the tab adds up to the same figure as All income collected.
 * `months` follows incomeTrendMonths(r).
 */
export function dashboardIncomeWithBd(m: MisEngine, r: Range, trend: Record<string, number | string>[], bd: { period: BdIncome; months: readonly BdIncome[] }) {
  const currencies = [...new Set([bd.period, ...bd.months].flatMap((x) => withBdCurrencies(m, x)))]
  return {
    currencies,
    trend: trend.map((row, i) => ({ ...row, ...Object.fromEntries(currencies.map((c) => [`bd_${c}`, bdAmount(bd.months[i], c)])) })),
    period: currencies.map((currency) => ({ currency, bd: bdAmount(bd.period, currency), all: allIncome(m, r, currency, bd.period) })),
  }
}
export type DashboardBdIncome = ReturnType<typeof dashboardIncomeWithBd>

/** Every dashboard figure (summary + charts). Used by the assistant and tests; the page computes the charts only when shown. */
export function dashboard(m: MisEngine, r: Range) {
  return { ...dashboardSummary(m, r), ...dashboardCharts(m, r) }
}
export type DashboardData = ReturnType<typeof dashboard>

type Compared = { value: number; previous: number }
type ComparedRate = { value: number | null; previous: number | null }
export type PlatformFigures = {
  enquiries: Compared
  converted: Compared
  conversionRate: ComparedRate
  /** Weekly MIS only: how many of the week's own enquiries converted that week (what its conversion rate counts). */
  convertedEnquiries?: Compared
  overdueFollowUps: number
}

/**
 * What a conversion rate counts. "period": every conversion in the period, including leads that enquired earlier (Dashboard, Monthly
 * MIS). "same-week" (Weekly MIS): only the week's own enquiries that converted that week; a week is short enough that older leads
 * otherwise push the rate far above 100%.
 */
export type RateBasis = "period" | "same-week"

/**
 * Google / Meta / Other headline for a period and the period of equal length before it. Read-only: built from
 * the same engine calls as `dashboard()` (enquiries, won stage reached) and `weekly()` (overdue follow-ups), so
 * the numbers always agree with those reports.
 */
/** `prev` defaults to the same-length range before `r`; the Monthly MIS passes the previous calendar month. */
export const platformSummary = oncePerEngine(function platformSummary(m: MisEngine, r: Range, prev: Range = previousRange(r), basis: RateBasis = "period") {
  const figures = (platform: Platform | null): PlatformFigures => {
    const f = { platform }
    const enq = (rr: Range) => m.enquiries(rr, f).length
    const won = (rr: Range) => LEAD_TYPES.reduce((a, t) => a + (m.wonStage(t) ? m.reached(rr, m.wonStage(t), f).length : 0), 0)
    const enquiries = { value: enq(r), previous: enq(prev) }
    const converted = { value: won(r), previous: won(prev) }
    const own = (rr: Range) => m.convertedEnquiries(rr, f).length
    const rated = basis === "same-week" ? { value: own(r), previous: own(prev) } : converted
    return {
      enquiries,
      converted,
      conversionRate: { value: pct(rated.value, enquiries.value), previous: pct(rated.previous, enquiries.previous) },
      ...(basis === "same-week" ? { convertedEnquiries: rated } : {}),
      overdueFollowUps: m.followUpsOverdue(r, f).length,
    }
  }
  const platforms = PLATFORMS.map((platform) => ({ platform, label: PLATFORM_LABEL[platform], ...figures(platform) }))
  const total = figures(null)
  const other = platforms.find((p) => p.platform === "other")!
  return { range: r, previous: prev, platforms, total, otherShare: pct(other.enquiries.value, total.enquiries.value) }
})
export type PlatformSummary = ReturnType<typeof platformSummary>

export function hrServicePerformance(m: MisEngine, r: Range, basis: RateBasis = "period") {
  const won = m.wonStage("hr_service")
  const types = [...new Set(m.leadsOf({ type: "hr_service" }).map((l) => l.serviceType || "Not specified"))].sort()
  return types
    .map((st) => {
      const pred = (l: RLead) => (l.serviceType || "Not specified") === st
      const enquiries = m.enquiries(r, { type: "hr_service", pred }).length
      const converted = won ? m.reached(r, won, { pred }).length : 0
      const lost = m.entered(r, ["lost"], { type: "hr_service", pred }).length
      const open = m.openLeads({ type: "hr_service", pred }).length
      const rated = basis === "same-week" ? m.convertedEnquiries(r, { type: "hr_service", pred }).length : converted
      return { service: st, enquiries, converted, lost, open, conversionRate: pct(rated, enquiries) }
    })
    .filter((x) => x.enquiries || x.converted || x.lost || x.open)
}

export function nonConversion(m: MisEngine, r: Range, type?: LeadType) {
  const counts = new Map<string, { type: LeadType; reason: string; count: number }>()
  for (const l of m.entered(r, ["lost"], { type })) {
    const reason = l.nonConversionReason || "(no reason given)"
    const k = `${l.type}|${reason}`
    const cur = counts.get(k) ?? { type: l.type, reason, count: 0 }
    cur.count++
    counts.set(k, cur)
  }
  return [...counts.values()].sort((a, b) => b.count - a.count)
}

export function sourcePerformance(m: MisEngine, r: Range) {
  return LEAD_TYPES.flatMap((t) =>
    PLATFORMS.map((pl) => {
      const enq = m.enquiries(r, { type: t, platform: pl }).length
      const contacted = m.stagesOf(t).find((s) => s.key === "contacted")
      const won = m.wonStage(t)
      const conv = won ? m.reached(r, won, { platform: pl }).length : 0
      return {
        type: LEAD_TYPE_LABEL[t],
        platform: PLATFORM_LABEL[pl],
        enquiries: enq,
        contacted: contacted ? m.reached(r, contacted, { platform: pl }).length : 0,
        converted: conv,
        conversionRate: pct(conv, enq),
      }
    }),
  )
}

// ───────────────────────────── Weekly MIS
export type PlatformRow = {
  label: string
  google?: number | null
  meta?: number | null
  other?: number | null
  total: number | null
  fmt: Fmt
  indent?: number
  note?: string
}
export type ReportSection = { id: string; title: string; kind: "platform" | "plain"; rows: PlatformRow[]; note?: string }

/** BD payments received per currency, in paise/cents (bdPaymentsReceived). null: Business Development is off or not permitted. */
export type BdIncome = readonly { currency: string; minor: number }[] | null

/**
 * The one definition of income in every report. Recruitment and HR services: payments on income records by payment date. Combined adds
 * Business Development payments received (reversals taken off). Without BD the total says it is recruitment and HR services only.
 */
export const INCOME_BASIS = {
  own: "Recruitment and HR services income collected",
  bd: "Business Development payments received",
  all: "All income collected: recruitment, HR services and Business Development",
} as const
const bdAmount = (bd: BdIncome | undefined, currency: string) => (bd?.find((x) => x.currency === currency)?.minor ?? 0) / 100
const withBdCurrencies = (m: MisEngine, bd: BdIncome | undefined) => {
  const own = m.currencies()
  return [...own, ...(bd ?? []).filter((x) => x.minor !== 0 && !own.includes(x.currency)).map((x) => x.currency)]
}
const allIncome = (m: MisEngine, r: Range, currency: string, bd: BdIncome | undefined) =>
  Math.round((m.collected(r, null, currency) + bdAmount(bd, currency)) * 100) / 100

/**
 * What "Money received" and the money goal count: moneyByCurrency plus Business Development payments (allIncome). Targets and outstanding
 * stay as they are. `bd` null or left out: recruitment and HR services only, and the screen has to say so.
 */
export function moneyWithBd(m: MisEngine, r: Range, bd?: BdIncome): MoneyByCurrency[] {
  const own = moneyByCurrency(m, r)
  return withBdCurrencies(m, bd).map((currency) => {
    const row = own.find((x) => x.currency === currency) ?? { currency, collected: 0, target: 0, achievement: null, outstanding: 0 }
    const collected = allIncome(m, r, currency, bd)
    return { ...row, collected, achievement: pct(collected, row.target) }
  })
}
export const receivedIn = (m: MisEngine, r: Range, currency: string, bd?: BdIncome) => allIncome(m, r, currency, bd)

/** Unpaid money by the same names everywhere. Totals only: recruitment and Business Development records are never merged. */
export const UNPAID_BASIS = {
  own: "Recruitment and HR services outstanding",
  bd: "Business Development outstanding",
  all: "All outstanding: recruitment, HR services and Business Development",
} as const
/** What an outstanding figure of this period covers: a balance on a day, whenever the money was billed. */
export const unpaidWhen = (m: MisEngine, r: Range) => (m.refDate(r) >= m.today ? "right now" : "at period end")

export type Unpaid = { currency: string; own: number; bd: number; all: number }
/** The one combined outstanding balance on a day. `owed` (bdOutstanding) is null without Business Development; currencies are never added. */
export function unpaidByCurrency(m: MisEngine, asOf: ISODate, owed?: BdIncome): Unpaid[] {
  return withBdCurrencies(m, owed).map((currency) => {
    const own = m.outstanding(asOf, null, currency)
    const bd = bdAmount(owed, currency)
    return { currency, own, bd, all: Math.round((own + bd) * 100) / 100 }
  })
}

/** `bd`: BD payments received in the week. `owed`: BD money unpaid at its end (bdReport's outstandingMinor). */
export const weekly = oncePerEngine(weeklyOf)
function weeklyOf(m: MisEngine, r: Range, bd?: BdIncome, owed?: BdIncome) {
  const sections: ReportSection[] = []
  const byPlatform = (fn: (p: Platform | null) => number): Pick<PlatformRow, "google" | "meta" | "other" | "total"> => ({
    google: fn("google"),
    meta: fn("meta"),
    other: fn("other"),
    total: fn(null),
  })

  const titles: Record<LeadType, string> = {
    candidate: "A. Candidate Leads",
    employer: "B. Employer Leads",
    hr_service: "C. Other HR Services",
  }
  for (const t of LEAD_TYPES) {
    const rows: PlatformRow[] = [
      { label: "Total enquiries", fmt: "int", ...byPlatform((p) => m.enquiries(r, { type: t, platform: p }).length) },
    ]
    for (const s of m.reportStages(t))
      rows.push({ label: s.reportLabel!, fmt: "int", indent: 1, ...byPlatform((p) => m.reached(r, s, { platform: p }).length) })
    if (t === "employer") {
      rows.push({
        label: "Positions required (enquiries in period)",
        fmt: "int",
        indent: 1,
        ...byPlatform((p) => m.enquiries(r, { type: t, platform: p }).reduce((a, l) => a + (l.positionsRequired ?? 0), 0)),
      })
    }
    rows.push({
      label: "Lost / not converted",
      fmt: "int",
      indent: 1,
      ...byPlatform((p) => m.entered(r, ["lost"], { type: t, platform: p }).length),
    })
    rows.push({
      label: "Open pipeline (latest data)",
      fmt: "int",
      indent: 1,
      ...byPlatform((p) => m.openLeads({ type: t, platform: p }).length),
    })
    const b = m.dataBasis(r, t)
    sections.push({ id: t, title: titles[t], kind: "platform", rows, note: basisNote(b) })
  }

  // Follow-ups
  sections.push({
    id: "followups",
    title: "D. Follow-up Monitoring (latest data)",
    kind: "platform",
    rows: [
      { label: "Follow-ups due in period", fmt: "int", ...byPlatform((p) => m.followUpsDue(r, { platform: p }).length) },
      { label: "Overdue follow-ups", fmt: "int", ...byPlatform((p) => m.followUpsOverdue(r, { platform: p }).length) },
    ],
    note: "Includes On Hold leads; excludes won and lost leads.",
  })

  // Income
  const income: PlatformRow[] = []
  const ms = monthRange(r.to)
  const mtd: Range = { from: ms.from, to: r.to }
  for (const cur of m.currencies()) {
    for (const t of INCOME_TYPES)
      income.push({ label: `${INCOME_TYPE_LABEL[t]} – collected (${cur})`, total: m.collected(r, t, cur), fmt: "money" })
    if (!owed)
      income.push({ label: `Outstanding invoices at period end (${cur})`, total: m.outstanding(m.refDate(r), null, cur), fmt: "money" })
    income.push({ label: `Proposed this period (${cur})`, total: m.byStatus("proposed", r, null, cur), fmt: "money", indent: 1 })
    income.push({ label: `Expected this period (${cur})`, total: m.byStatus("expected", r, null, cur), fmt: "money", indent: 1 })
    for (const t of INCOME_TYPES) {
      const tgt = m.target(ms, t, cur)
      if (!tgt) continue
      const got = m.collected(mtd, t, cur)
      income.push({ label: `${INCOME_TYPE_LABEL[t]} – ${formatMonth(ms.from)} target (${cur})`, total: tgt, fmt: "money" })
      income.push({ label: "Collected month-to-date", total: got, fmt: "money", indent: 1 })
      income.push({ label: "Shortfall to target", total: Math.max(tgt - got, 0), fmt: "money", indent: 1 })
      income.push({ label: "Achievement %", total: pct(got, tgt), fmt: "pct", indent: 1 })
    }
  }
  if (owed)
    for (const x of unpaidByCurrency(m, m.refDate(r), owed))
      for (const part of ["own", "bd", "all"] as const)
        income.push({ label: `${UNPAID_BASIS[part]}, ${unpaidWhen(m, r)} (${x.currency})`, total: x[part], fmt: "money", indent: part === "all" ? 0 : 1 })
  const allCurrencies = withBdCurrencies(m, bd)
  if (bd) for (const cur of allCurrencies) income.push({ label: `${INCOME_BASIS.bd} (${cur})`, total: bdAmount(bd, cur), fmt: "money" })
  if (bd && allCurrencies.length > 1)
    for (const cur of allCurrencies) income.push({ label: `${INCOME_BASIS.all} (${cur})`, total: allIncome(m, r, cur, bd), fmt: "money" })
  const comb = m.combined(Object.fromEntries(allCurrencies.map((c) => [c, allIncome(m, r, c, bd)])), r.to)
  income.push({ label: `${bd ? INCOME_BASIS.all : INCOME_BASIS.own}, combined (${comb.note})`, total: comb.total, fmt: "money" })
  sections.push({ id: "income", title: "E. Income (per currency – never mixed)", kind: "plain", rows: income })

  // Performance
  const perf: PlatformRow[] = [
    {
      label: "Conversions (joined / joining confirmed / converted)",
      fmt: "int",
      ...byPlatform((p) => LEAD_TYPES.reduce((a, t) => a + (m.wonStage(t) ? m.reached(r, m.wonStage(t), { platform: p }).length : 0), 0)),
    },
    {
      label: "Enquiries contacted",
      fmt: "int",
      ...byPlatform((p) =>
        LEAD_TYPES.reduce((a, t) => {
          const s = m.stagesOf(t).find((x) => x.key === "contacted")
          return a + (s ? m.reached(r, s, { platform: p }).length : 0)
        }, 0),
      ),
    },
  ]
  sections.push({ id: "performance", title: "F. Source Performance", kind: "platform", rows: perf })

  const hrDetails = m
    .enquiries(r, { type: "hr_service" })
    .sort((a, b) => (a.enquiryDate < b.enquiryDate ? -1 : 1))
    .map((l) => ({
      date: l.enquiryDate,
      name: l.name,
      location: l.location,
      platform: PLATFORM_LABEL[l.platform],
      service: l.serviceType,
      stage: m.currentStage(l)?.label ?? "",
      conversion: l.conversionStatus,
      reason: l.nonConversionReason,
    }))

  const people = peoplePerformance(m, r)

  return {
    range: r,
    sections,
    hrDetails,
    nonConversion: nonConversion(m, r),
    people,
    services: hrServicePerformance(m, r, "same-week"),
    lastImportDate: m.lastImportDate,
    dataAsOf: m.dataAsOf(),
    // Stale when the newest data (import or manual activity) predates the elapsed part of the week.
    // Manual activity today, which the figures already include, must not leave an "upload a newer
    // export" banner claiming the data is old; an old import with nothing newer still warns.
    stale: !!m.dataAsOf() && m.dataAsOf()! < (r.to < m.today ? r.to : m.today),
  }
}
export type WeeklyReport = ReturnType<typeof weekly>

export function peoplePerformance(m: MisEngine, r: Range) {
  const out: { team: string; person: string; newLeads: number; conversions: number; open: number; overdue: number }[] = []
  const overdue = m.followUpsOverdue(r)
  for (const [team, types] of [
    ["Recruitment", ["candidate", "employer"]],
    ["HR services", ["hr_service"]],
  ] as [string, LeadType[]][]) {
    for (const u of m.owners(types)) {
      const pred = (l: RLead) => l.assignedTo === u
      out.push({
        team,
        person: u,
        newLeads: m.enquiries(r, { pred }).filter((l) => types.includes(l.type)).length,
        conversions: types.reduce((a, t) => a + (m.wonStage(t) ? m.reached(r, m.wonStage(t), { pred }).length : 0), 0),
        open: m.openLeads({ pred }).filter((l) => types.includes(l.type)).length,
        overdue: overdue.filter((l) => l.assignedTo === u && types.includes(l.type)).length,
      })
    }
  }
  return out
}

export function basisNote(b: { basis: string; confirmed: number; observed: number; baseline: number }) {
  switch (b.basis) {
    case "confirmed":
      return "Stage figures use confirmed stage dates from the CRM export."
    case "observed":
      return "Stage figures are observed between imports (accurate to the interval between two uploads)."
    case "mixed":
      return "Stage figures combine confirmed stage dates and changes observed between imports."
    default:
      return b.baseline
        ? "No dated stage changes in this period. Stages seen in the first (baseline) import are not counted as new."
        : "No stage history in this period."
  }
}

// ───────────────────────────── Monthly MIS
export type PeriodRow = {
  label: string
  fmt: Fmt
  indent?: number
  header?: boolean
  current?: number | null
  previous?: number | null
  change?: number | null
  changePct?: number | null
  qtd?: number | null
  ytd?: number | null
  note?: string
}

/** The four periods of the Monthly MIS, in the order `monthly` expects its BD figures: month, previous month, quarter and year to date. */
export function monthlyRanges(month: ISODate, fyStartMonth: number): [Range, Range, Range, Range] {
  const cur = monthRange(month)
  return [
    cur,
    previousMonth(month),
    { from: quarterRange(month, fyStartMonth).from, to: cur.to },
    { from: fiscalYearStart(month, fyStartMonth), to: cur.to },
  ]
}

/** The days the Monthly MIS shows unpaid money for: the end of the month and of the month before. */
export const monthlyOwedDates = (month: ISODate): ISODate[] => [monthRange(month).to, previousMonth(month).to]

/** `owed`: BD money unpaid at the end of the month and of the month before (bdOutstanding of monthlyOwedDates). */
export const monthly = oncePerEngine(monthlyOf)
function monthlyOf(
  m: MisEngine,
  month: ISODate,
  bd?: readonly NonNullable<BdIncome>[] | null,
  owed?: readonly NonNullable<BdIncome>[] | null,
) {
  const ranges = monthlyRanges(month, m.settings.fyStartMonth)
  const [cur, prev, q, y] = ranges
  const bdIn = (r: Range): BdIncome => bd?.[ranges.indexOf(r)] ?? null
  const allCurrencies = [...new Set([...m.currencies(), ...(bd ?? []).flatMap((x) => withBdCurrencies(m, x))])]
  const rows: PeriodRow[] = []
  const head = (label: string) => rows.push({ label, fmt: "text", header: true })
  const add = (label: string, fn: (r: Range) => number | null, fmt: Fmt = "int", indent = 1, snapshot = false) => {
    const c = fn(cur)
    const p = fn(prev)
    rows.push({ label, fmt, indent, current: c, previous: p, ...change(c, p), qtd: snapshot ? null : fn(q), ytd: snapshot ? null : fn(y) })
  }
  const won = (r: Range, f = {}) => LEAD_TYPES.reduce((a, t) => a + (m.wonStage(t) ? m.reached(r, m.wonStage(t), f).length : 0), 0)

  head("1. Executive summary")
  add("Total enquiries", (r) => m.enquiries(r).length)
  add("Google enquiries", (r) => m.enquiries(r, { platform: "google" }).length)
  add("Meta enquiries", (r) => m.enquiries(r, { platform: "meta" }).length)
  for (const t of LEAD_TYPES) {
    const w = m.wonStage(t)
    if (w) add(`${LEAD_TYPE_LABEL[t]}: ${w.label.toLowerCase()}`, (r) => m.reached(r, w).length)
  }
  add("Overall conversion rate %", (r) => pct(won(r), m.enquiries(r).length), "pct")
  for (const c of m.currencies()) {
    add(`${INCOME_BASIS.own} (${c})`, (r) => m.collected(r, null, c), "money")
    add(`Income target (${c})`, (r) => m.target(r, null, c), "money")
    add(`Target achievement % (${c})`, (r) => pct(m.collected(r, null, c), m.target(r, null, c)), "pct")
  }

  const addBd = () => {
    if (!bd) return
    for (const c of allCurrencies) {
      add(`${INCOME_BASIS.bd} (${c})`, (r) => bdAmount(bdIn(r), c), "money")
      add(`${INCOME_BASIS.all} (${c})`, (r) => allIncome(m, r, c, bdIn(r)), "money")
    }
  }
  addBd()

  head("2. Marketing lead performance")
  for (const t of LEAD_TYPES)
    for (const p of PLATFORMS)
      add(`${LEAD_TYPE_LABEL[t]} enquiries – ${PLATFORM_LABEL[p]}`, (r) => m.enquiries(r, { type: t, platform: p }).length)
  add("Conversions from Google", (r) => won(r, { platform: "google" }))
  add("Conversions from Meta", (r) => won(r, { platform: "meta" }))

  const titles: Record<LeadType, string> = {
    candidate: "3. Candidate recruitment funnel",
    employer: "4. Employer recruitment funnel",
    hr_service: "5. Other HR services",
  }
  for (const t of LEAD_TYPES) {
    head(titles[t])
    add("Enquiries received", (r) => m.enquiries(r, { type: t }).length)
    for (const s of m.reportStages(t)) add(s.reportLabel!, (r) => m.reached(r, s).length)
    add("Lost / not converted", (r) => m.entered(r, ["lost"], { type: t }).length)
    add("Open pipeline (latest data)", () => m.openLeads({ type: t }).length, "int", 1, true)
    if (t === "hr_service") {
      const won = m.wonStage("hr_service")
      for (const st of [
        ...new Set(
          m
            .leadsOf({ type: t })
            .map((l) => l.serviceType)
            .filter(Boolean),
        ),
      ].sort() as string[]) {
        const pred = (l: RLead) => l.serviceType === st
        add(`${st}: enquiries`, (r) => m.enquiries(r, { type: t, pred }).length, "int", 2)
        if (won) add(`${st}: converted`, (r) => m.reached(r, won, { pred }).length, "int", 2)
      }
    }
  }

  head("6. Income")
  for (const c of m.currencies()) {
    for (const t of INCOME_TYPES) {
      add(`${INCOME_TYPE_LABEL[t]} – collected (${c})`, (r) => m.collected(r, t, c), "money")
      add(`invoiced`, (r) => m.invoiced(r, t, c), "money", 2)
      add(`expected`, (r) => m.byStatus("expected", r, t, c), "money", 2)
      add(`proposed`, (r) => m.byStatus("proposed", r, t, c), "money", 2)
    }
  }
  addBd()
  head("7. Targets and achievement")
  for (const c of m.currencies()) {
    for (const t of INCOME_TYPES) {
      add(`${INCOME_TYPE_LABEL[t]} target (${c})`, (r) => m.target(r, t, c), "money")
      add(`achievement %`, (r) => pct(m.collected(r, t, c), m.target(r, t, c)), "pct", 2)
      add(`shortfall`, (r) => (m.target(r, t, c) ? Math.max(m.target(r, t, c) - m.collected(r, t, c), 0) : null), "money", 2)
    }
  }
  head(
    owed && m.refDate(cur) >= m.today
      ? "8. Pending payments (this month: outstanding right now, last month: at its end)"
      : "8. Pending payments (outstanding at period end)",
  )
  for (const c of m.currencies()) {
    for (const t of INCOME_TYPES)
      add(`${INCOME_TYPE_LABEL[t]} outstanding (${c})`, (r) => m.outstanding(m.refDate(r), t, c), "money", 1, true)
    add(`Invoices with balance due (${c})`, (r) => m.pendingInvoices(m.refDate(r), null, c), "int", 1, true)
  }
  if (owed) {
    const at = [cur, prev].map((r, i) => unpaidByCurrency(m, m.refDate(r), owed[i]))
    const of = (r: Range, c: string, part: "own" | "bd" | "all") => at[r === cur ? 0 : 1].find((x) => x.currency === c)?.[part] ?? 0
    for (const c of new Set(at.flat().map((x) => x.currency)))
      for (const part of ["own", "bd", "all"] as const) add(`${UNPAID_BASIS[part]} (${c})`, (r) => of(r, c, part), "money", 1, true)
  }
  const comb = m.combined(Object.fromEntries(allCurrencies.map((c) => [c, allIncome(m, cur, c, bdIn(cur))])), cur.to)
  rows.push({
    label: `${bd ? INCOME_BASIS.all : INCOME_BASIS.own}, this month, currencies combined`,
    fmt: "money",
    indent: 1,
    current: comb.total,
    note: comb.note,
  })

  head("9. Non-conversion analysis")
  const reasons = nonConversion(m, y)
  for (const rs of reasons) {
    add(
      `${LEAD_TYPE_LABEL[rs.type]}: ${rs.reason}`,
      (r) => m.entered(r, ["lost"], { type: rs.type, pred: (l) => (l.nonConversionReason || "(no reason given)") === rs.reason }).length,
    )
  }
  if (!reasons.length) rows.push({ label: "No leads were lost in this financial year.", fmt: "text", indent: 1 })

  head("10. Follow-up analysis (latest data)")
  add("Follow-ups due in period", (r) => m.followUpsDue(r).length, "int", 1, true)
  add("Overdue follow-ups", (r) => m.followUpsOverdue(r).length, "int", 1, true)

  return {
    month: cur,
    previous: prev,
    qtd: q,
    ytd: y,
    rows,
    basis: basisNote(m.dataBasis(cur)),
    lastImportDate: m.lastImportDate,
  }
}
export type MonthlyReport = ReturnType<typeof monthly>

// ───────────────────────────── income module
/**
 * Income figures per currency. `types` limits every number (headline, by type, trends) to those income types: the
 * Income Generation page uses it for its Recruitment Income (candidate + employer) and HR Service Income sections, so a
 * section never includes the other's money. Omitted = all income, exactly as before.
 */
export function incomeSummary(m: MisEngine, r: Range, types?: readonly IncomeType[]) {
  const scoped = types && types.length ? [...types] : null
  const sum = (fn: (t: IncomeType | null) => number) => Math.round((scoped ? scoped.reduce((a, t) => a + fn(t), 0) : fn(null)) * 100) / 100
  const currencies = m
    .currencies()
    .filter(
      (c) =>
        !scoped ||
        m.income.some((i) => scoped.includes(i.type) && i.currency === c) ||
        m.targets.some((x) => x.currency === c && x.incomeType !== "all" && scoped.includes(x.incomeType)),
    )
  const byCurrency = currencies.map((c) => {
    const collected = sum((t) => m.collected(r, t, c))
    const target = sum((t) => m.target(r, t, c))
    return {
      currency: c,
      proposed: sum((t) => m.byStatus("proposed", r, t, c)),
      expected: sum((t) => m.byStatus("expected", r, t, c)),
      invoiced: sum((t) => m.invoiced(r, t, c)),
      collected,
      outstanding: sum((t) => m.outstanding(m.refDate(r), t, c)),
      target,
      achievement: pct(collected, target),
      shortfall: target ? Math.max(target - collected, 0) : null,
      byType: (scoped ?? INCOME_TYPES).map((t) => ({
        type: t,
        label: INCOME_TYPE_LABEL[t],
        collected: m.collected(r, t, c),
        invoiced: m.invoiced(r, t, c),
        target: m.target(r, t, c),
        achievement: pct(m.collected(r, t, c), m.target(r, t, c)),
      })),
    }
  })
  const months = monthsBetween(r.from, r.to)
  const monthly = months.map((ms) => {
    const mr = monthRange(ms)
    const row: Record<string, string | number> = { label: formatMonth(ms) }
    for (const c of currencies) {
      row[`collected_${c}`] = sum((t) => m.collected(mr, t, c))
      row[`target_${c}`] = sum((t) => m.target(mr, t, c))
    }
    return row
  })
  const weeklyRows = weeksBetween(r.from, r.to, m.settings.weekStartDay)
    .slice(-26)
    .map((w) => {
      const row: Record<string, string | number> = { label: formatDayTick(w.from) }
      for (const c of currencies) row[`collected_${c}`] = sum((t) => m.collected(w, t, c))
      return row
    })
  return { byCurrency, monthly, weekly: weeklyRows, currencies }
}

export type { RStage }
