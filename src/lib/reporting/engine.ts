/**
 * Meptor MIS calculation engine (pure, no database access) – the single implementation of the
 * reporting rules used by the dashboard, module pages, Weekly / Monthly MIS and exports.
 *
 * Port of frappe-hr/apps/meptor_mis/meptor_mis/mis/engine.py with import-aware history:
 *  - Enquiries are counted by enquiry date.
 *  - A pipeline milestone counts in the period in which the lead FIRST reached that stage or any later
 *    stage ("first-reach"). Moving backwards never counts a stage twice.
 *  - Stage history comes from dated events: "confirmed" (date exported by the CRM) and "observed"
 *    (stage changed between two imports; dated at the later import). "Baseline" events (the first
 *    time a lead was seen) prove a stage was reached on or before that date, but the real date is
 *    unknown, so those stages are never counted as reached in any period.
 *  - Open pipeline and follow-ups are snapshots of the latest imported data.
 *  - Money is per currency. Collected = sum of payments by payment date. Currencies are combined only
 *    with a verified exchange rate.
 */
import { inRange, type ISODate, type Range } from "@/lib/dates"
import {
  followableCategories,
  type EventSource,
  type IncomeStatus,
  type IncomeType,
  type LeadType,
  type Platform,
  type StageCategory,
} from "@/lib/domain"

export type RStage = {
  id: number
  leadType: LeadType
  key: string
  label: string
  rank: number | null
  category: StageCategory
  reportLabel: string | null
  sortOrder: number
  isActive: boolean
}

export type RLead = {
  id: string
  type: LeadType
  externalId: string | null
  name: string
  phone?: string | null
  platform: Platform
  sourceName: string | null
  enquiryDate: ISODate
  stageId: number
  assignedTo: string | null
  location: string | null
  serviceType: string | null
  nonConversionReason: string | null
  nextFollowUp: ISODate | null
  positionsRequired: number | null
  conversionStatus: string | null
  jobRole?: string | null
  recruitmentStatus?: string | null
  placementStatus?: string | null
  consultationStatus?: string | null
  proposalAgreementStatus?: string | null
  followUpStatus?: string | null
}

export type REvent = { leadId: string; stageId: number; source: EventSource; date: ISODate; observedFrom: ISODate | null }

export type RIncome = {
  id: string
  externalId?: string
  type: IncomeType
  status: IncomeStatus
  amount: number
  currency: string
  incomeDate: ISODate
  invoiceDate: ISODate | null
  relatedLeadId: string | null
  /** Assigned consultant (a user id), mainly for HR-service income. */
  consultantId?: string | null
}
export type RPayment = { entryId: string; date: ISODate; amount: number; currency: string }
export type RTarget = {
  periodType: "month" | "quarter" | "year"
  periodStart: ISODate
  incomeType: IncomeType | "all"
  amount: number
  currency: string
  shortfallReason?: string | null
  improvementSuggestion?: string | null
}
export type RFxRate = { from: string; to: string; rate: number; effectiveFrom: ISODate; verified: boolean; source: string | null }

export type EngineSettings = {
  baseCurrency: string
  currencies: string[]
  overdueIncludesOnHold: boolean
  weekStartDay: number
  fyStartMonth: number
}

export type EngineInput = {
  stages: RStage[]
  leads: RLead[]
  events: REvent[]
  income: RIncome[]
  payments: RPayment[]
  targets: RTarget[]
  fxRates: RFxRate[]
  settings: EngineSettings
  today: ISODate
  /** Reporting date of the most recent committed import (snapshot "as of"). */
  lastImportDate: ISODate | null
  /** Baseline-event count from the loader (scoped loads); omitted = counted from `events`. */
  baselineEventCount?: number
  /** Latest committed import per data type, read in the loader's single batch statement (freshness chips). */
  lastImports?: { dataType: string; reportingDate: string; committedAt: string }[]
  /** Latest dated activity across ALL lead types, archived included (loader scalar). Scoped loads
      (employer page = employer leads only) otherwise report an older "Data as of" than the
      dashboard, and archiving today's QA record moved the date backwards (2026-12-22). */
  globalLatestActivityDate?: ISODate | null
  /** An engine over the same stages: the history of every lead that did not change is taken from it instead of being worked out again. */
  reuse?: { engine: MisEngine; changed: (leadId: string) => boolean }
}

export type LeadFilter = { type?: LeadType; platform?: Platform | null; pred?: (l: RLead) => boolean }

export function pct(a: number, b: number): number | null {
  return b ? Math.round((1000 * a) / b) / 10 : null
}

const round2 = (n: number) => Math.round(n * 100) / 100

/** One date of a lead; `at` = the place of the lead in its list. */
type DatedLead = { date: ISODate; at: number; lead: RLead }

export class MisEngine {
  readonly stages: RStage[]
  readonly stageById: Map<number, RStage>
  readonly leads: RLead[]
  readonly leadById: Map<string, RLead>
  readonly settings: EngineSettings
  readonly today: ISODate
  readonly lastImportDate: ISODate | null
  readonly income: RIncome[]
  readonly targets: RTarget[]
  private readonly payments: Map<string, RPayment[]>
  private readonly fx: RFxRate[]
  /** lead id → rank → first-reach date (null = reached, date unknown) */
  readonly firstReach = new Map<string, Map<number, ISODate | null>>()
  /** lead id → dated (non-baseline) events */
  readonly datedEvents = new Map<string, (REvent & { stage: RStage; undone?: boolean })[]>()
  readonly allEvents: REvent[]
  /** Baseline events counted by the loader in SQL (a scoped load does not carry every event). */
  readonly baselineEventCount: number | undefined
  readonly lastImports: { dataType: string; reportingDate: string; committedAt: string }[]
  private readonly globalLatestActivityDate: ISODate | null

  constructor(input: EngineInput) {
    this.stages = [...input.stages].sort((a, b) => a.sortOrder - b.sortOrder)
    this.stageById = new Map(this.stages.map((s) => [s.id, s]))
    this.leads = input.leads
    this.leadById = new Map(input.leads.map((l) => [l.id, l]))
    this.settings = input.settings
    this.today = input.today
    this.lastImportDate = input.lastImportDate
    this.income = input.income
    this.targets = input.targets
    this.fx = input.fxRates
    this.allEvents = input.events
    this.baselineEventCount = input.baselineEventCount
    this.lastImports = input.lastImports ?? []
    this.globalLatestActivityDate = input.globalLatestActivityDate ?? null
    this.payments = new Map()
    for (const p of input.payments) {
      const list = this.payments.get(p.entryId) ?? []
      list.push(p)
      this.payments.set(p.entryId, list)
    }
    const { reuse } = input
    if (reuse) {
      for (const [id, reach] of reuse.engine.firstReach) if (!reuse.changed(id)) this.firstReach.set(id, reach)
      for (const [id, dated] of reuse.engine.datedEvents) if (!reuse.changed(id)) this.datedEvents.set(id, dated)
    }
    const byLead = new Map<string, REvent[]>()
    for (const e of input.events) {
      if (reuse && !reuse.changed(e.leadId)) continue
      const list = byLead.get(e.leadId) ?? []
      list.push(e)
      byLead.set(e.leadId, list)
    }
    for (const [leadId, evs] of byLead) this.computeFirstReach(leadId, evs)
  }

  /**
   * Latest dated activity in the loaded data (enquiry, stage event, income or payment date), never after today.
   * Manual entries made today count here even when the last Excel import is old, so freshness must not be
   * judged from imports alone.
   */
  private latestActivity: ISODate | null | undefined
  latestActivityDate(): ISODate | null {
    // Scans every lead and event; pages ask more than once per render (freshness chip, data-as-of).
    // Engine data never changes after construction, so the answer is memoised.
    if (this.latestActivity !== undefined) return this.latestActivity
    let latest: ISODate | null = null
    const see = (d: ISODate | null | undefined) => {
      if (d && d <= this.today && (!latest || d > latest)) latest = d
    }
    for (const l of this.leads) see(l.enquiryDate)
    for (const e of this.allEvents) see(e.date)
    for (const i of this.income) {
      see(i.incomeDate)
      see(i.invoiceDate)
    }
    for (const list of this.payments.values()) for (const pay of list) see(pay.date)
    see(this.globalLatestActivityDate)
    this.latestActivity = latest
    return latest
  }

  /** "Data as of": the newer of the last import and the latest activity (manual entries included). */
  dataAsOf(): ISODate | null {
    const activity = this.latestActivityDate()
    if (!this.lastImportDate) return activity
    return activity && activity > this.lastImportDate ? activity : this.lastImportDate
  }

  /**
   * Owner decision (25 Dec 2026): a candidate moved out of Joined again leaves the reports as joined; the history rows stay.
   * Gives the test for a Joined event that no longer counts: all of them while the candidate stands before or beside Joined, and
   * after joining again only the ones from before they were moved out.
   */
  private undoneWon(leadId: string, evs: REvent[]): (e: REvent, stage: RStage) => boolean {
    const lead = this.leadById.get(leadId)
    const now = lead && this.stageById.get(lead.stageId)
    if (!lead || lead.type !== "candidate" || !now) return () => false
    if (now.category !== "won") return (_, stage) => stage.category === "won" && (now.rank === null || now.rank < (stage.rank ?? 0))
    // Joined again: in the order they were recorded, the moves between two Joined ones say the first was taken back.
    const counted = new Set<REvent>()
    let movedOut = false
    for (const e of evs) {
      const category = this.stageById.get(e.stageId)?.category
      if (category !== "won") {
        movedOut ||= counted.size > 0 && e.source !== "inferred"
        continue
      }
      if (movedOut) counted.clear()
      movedOut = false
      counted.add(e)
    }
    return (e, stage) => stage.category === "won" && !counted.has(e)
  }

  /** First-reach rule (see file header). Exposed for tests. */
  private computeFirstReach(leadId: string, evs: REvent[]) {
    const undone = this.undoneWon(leadId, evs)
    const dated: (REvent & { stage: RStage; undone?: boolean })[] = []
    // An undone Joined still proves the stages before it, as any later stage does.
    const rankOf = (e: { stage: RStage; undone?: boolean }) => (e.stage.rank && e.undone ? e.stage.rank - 1 : e.stage.rank)
    const baselines: { rank: number; date: ISODate }[] = []
    let maxRank = 0
    for (const e of evs) {
      const stage = this.stageById.get(e.stageId)
      if (!stage) continue
      const gone = undone(e, stage)
      const rank = rankOf({ stage, undone: gone })
      if (e.source === "baseline" || (e.source === "inferred" && !e.observedFrom)) {
        if (rank) baselines.push({ rank, date: e.date })
      } else dated.push(gone ? { ...e, stage, undone: true } : { ...e, stage })
      if (rank && rank > maxRank) maxRank = rank
    }
    dated.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    this.datedEvents.set(leadId, dated)
    // Earliest baseline date at or above each rank, computed once per lead (suffix minimum) instead of
    // filtering and sorting the baselines again for every rank.
    const baseFrom: (ISODate | undefined)[] = new Array(maxRank + 2)
    for (const b of baselines) if (!baseFrom[b.rank] || b.date < baseFrom[b.rank]!) baseFrom[b.rank] = b.date
    for (let k = maxRank - 1; k >= 1; k--)
      if (baseFrom[k + 1] && (!baseFrom[k] || baseFrom[k + 1]! < baseFrom[k]!)) baseFrom[k] = baseFrom[k + 1]
    const reach = new Map<number, ISODate | null>()
    for (let k = 1; k <= maxRank; k++) {
      let dmin: ISODate | null = null
      for (const e of dated) {
        const rank = rankOf(e)
        if (rank && rank >= k) {
          dmin = e.date
          break // sorted ascending
        }
      }
      const base = baseFrom[k]
      if (base !== undefined) {
        // Covered by a baseline: reached on or before the baseline date, real date unknown. Only a dated
        // event at exactly this stage (on/before the baseline) gives the date; skipped stages stay unknown.
        const exact = dated.find((e) => e.stage.rank === k && e.date <= base)
        reach.set(k, exact ? exact.date : null)
      } else if (dmin) reach.set(k, dmin)
    }
    this.firstReach.set(leadId, reach)
  }

  stage(id: number) {
    return this.stageById.get(id)
  }

  stagesOf(type: LeadType, opts: { pipelineOnly?: boolean; includeInactive?: boolean } = {}) {
    return this.stages.filter((s) => s.leadType === type && (opts.includeInactive || s.isActive) && (!opts.pipelineOnly || s.rank !== null))
  }

  wonStage(type: LeadType) {
    return this.stagesOf(type)
      .filter((s) => s.category === "won")
      .sort((a, b) => (b.rank ?? 0) - (a.rank ?? 0))[0]
  }

  /** Stages shown as rows in the MIS (have a report label), in pipeline order. */
  reportStages(type: LeadType) {
    return this.stagesOf(type, { pipelineOnly: true })
      .filter((s) => s.reportLabel)
      .sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0))
  }

  // ───────────────────────────── lead counts
  /**
   * Leads of one type and/or platform, in the original order, built once per engine. The reports call the lead filters
   * hundreds of times per page; scanning one bucket instead of every lead gives the same rows for a fraction of the work.
   * Internal: callers must not mutate the returned array (public methods return copies).
   */
  private bucket(type?: LeadType, platform?: Platform | null): readonly RLead[] {
    if (!type && !platform) return this.leads
    const key = `${type ?? ""}|${platform ?? ""}`
    let b = this.leadBuckets.get(key)
    if (!b) {
      b = this.leads.filter((l) => (!type || l.type === type) && (!platform || l.platform === platform))
      this.leadBuckets.set(key, b)
    }
    return b
  }
  private readonly leadBuckets = new Map<string, RLead[]>()

  /** Same rows as filtering every lead by type, platform and predicate (in that order). */
  private select(f: LeadFilter, extra?: (l: RLead) => boolean): RLead[] {
    const b = this.bucket(f.type, f.platform)
    const pred = f.pred
    if (!pred && !extra) return b.slice()
    return b.filter((l) => (!pred || pred(l)) && (!extra || extra(l)))
  }

  /**
   * The same rows, in the same order, as `select` with "one of its `dates` is in the range". The dates of a bucket are sorted once per
   * engine (`what` names them), so a figure only looks at the leads of its own period: a report asks for hundreds of figures.
   */
  private selectDated(r: Range, f: LeadFilter, what: string, dates: (l: RLead) => readonly (ISODate | null | undefined)[]): RLead[] {
    const index = this.datesInOrder(f, what, dates)
    const firstWhere = (is: (date: ISODate) => boolean) => {
      let low = 0
      let high = index.length
      while (low < high) {
        const mid = (low + high) >> 1
        if (is(index[mid].date)) high = mid
        else low = mid + 1
      }
      return low
    }
    const pred = f.pred
    return index
      .slice(
        firstWhere((d) => d >= r.from),
        firstWhere((d) => d > r.to),
      )
      .sort((a, b) => a.at - b.at)
      .filter((x, i, all) => (!i || all[i - 1].at !== x.at) && (!pred || pred(x.lead)))
      .map((x) => x.lead)
  }
  private readonly dateIndex = new Map<string, DatedLead[]>()

  /** One platform's dates are picked from everybody's: reading and sorting the dates is the slow part, and reports ask for all platforms. */
  private datesInOrder(f: LeadFilter, what: string, dates: (l: RLead) => readonly (ISODate | null | undefined)[]): DatedLead[] {
    const key = `${what}|${f.type ?? ""}|${f.platform ?? ""}`
    let index = this.dateIndex.get(key)
    if (!index) {
      index = f.platform
        ? this.datesInOrder({ type: f.type }, what, dates).filter((x) => x.lead.platform === f.platform)
        : this.bucket(f.type)
            .flatMap((lead, at) => dates(lead).flatMap((date) => (date ? [{ date, at, lead }] : [])))
            .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
      this.dateIndex.set(key, index)
    }
    return index
  }

  leadsOf(f: LeadFilter = {}) {
    return this.select(f)
  }

  enquiries(r: Range, f: LeadFilter = {}) {
    return this.selectDated(r, f, "enquiry", (l) => [l.enquiryDate])
  }

  /** Leads that first reached `stage` (or any later stage) inside the range. */
  reached(r: Range, stage: RStage, f: LeadFilter = {}) {
    if (!stage.rank) return []
    return this.selectDated(r, { ...f, type: stage.leadType }, `reached ${stage.rank}`, (l) => [this.firstReach.get(l.id)?.get(stage.rank!)])
  }

  /**
   * The period's own enquiries that also converted (first reached their won stage) in that period: always a subset of
   * `enquiries`, so a rate built from it stays between 0 and 100%. `reached` also counts leads that enquired earlier.
   */
  convertedEnquiries(r: Range, f: LeadFilter = {}) {
    return this.enquiries(r, f).filter((l) => {
      const rank = this.wonStage(l.type)?.rank
      return !!rank && inRange(this.firstReach.get(l.id)?.get(rank) ?? null, r)
    })
  }

  /** Leads that moved into a stage of one of `categories` during the period (dated events only). */
  entered(r: Range, categories: StageCategory[], f: LeadFilter = {}) {
    return this.selectDated(r, f, `entered ${categories}`, (l) =>
      (this.datedEvents.get(l.id) ?? []).filter((e) => !e.undone && categories.includes(e.stage.category)).map((e) => e.date),
    )
  }

  currentStage(l: RLead) {
    return this.stageById.get(l.stageId)
  }

  isClosed(l: RLead) {
    const c = this.currentStage(l)?.category
    return c === "won" || c === "lost"
  }

  openLeads(f: LeadFilter = {}) {
    return this.select(f, (l) => this.currentStage(l)?.category === "open")
  }

  /** Follow-up rule (Frappe is_followable): every lead that is not won/lost; On Hold included by default. */
  followable(f: LeadFilter = {}) {
    const categories = followableCategories(this.settings.overdueIncludesOnHold)
    return this.select(f, (l) => {
      const c = this.currentStage(l)?.category
      return !c || categories.includes(c)
    })
  }

  /** Reference date for snapshot figures: period end, but never after today. */
  refDate(r: Range) {
    return r.to < this.today ? r.to : this.today
  }

  followUpsDue(r: Range, f: LeadFilter = {}) {
    return this.followable(f).filter((l) => inRange(l.nextFollowUp, r))
  }

  followUpsOverdue(r: Range, f: LeadFilter = {}) {
    const ref = this.refDate(r)
    return this.followable(f).filter((l) => !!l.nextFollowUp && l.nextFollowUp < ref)
  }

  /** Overdue as of today (latest data): the one definition for lists, badges and "latest data" cards. */
  followUpsOverdueNow(f: LeadFilter = {}) {
    return this.followable(f).filter((l) => !!l.nextFollowUp && l.nextFollowUp < this.today)
  }

  /** Current stage distribution (snapshot). */
  stageDistribution(type: LeadType, f: LeadFilter = {}) {
    const counts = new Map<number, number>()
    for (const l of this.leadsOf({ ...f, type })) counts.set(l.stageId, (counts.get(l.stageId) ?? 0) + 1)
    return this.stagesOf(type, { includeInactive: true })
      .map((s) => ({ stage: s, count: counts.get(s.id) ?? 0 }))
      .filter((x) => x.stage.isActive || x.count > 0)
  }

  /**
   * How milestone figures for this period were derived – shown as a data-quality note.
   * basis: confirmed | observed | mixed | none (no dated history in the period).
   */
  dataBasis(r: Range, type?: LeadType) {
    let confirmed = 0
    let observed = 0
    for (const [leadId, evs] of this.datedEvents) {
      if (type) {
        if (this.leadById.get(leadId)?.type !== type) continue
      }
      for (const e of evs) {
        if (!inRange(e.date, r)) continue
        if (e.source === "confirmed") confirmed++
        else if (e.source === "observed" || e.source === "inferred") observed++
      }
    }
    const baseline = this.baselineEventCount ?? this.allEvents.filter((e) => e.source === "baseline").length
    const basis = confirmed && observed ? "mixed" : confirmed ? "confirmed" : observed ? "observed" : "none"
    return { basis, confirmed, observed, baseline } as const
  }

  // ───────────────────────────── money
  currencies(): string[] {
    const set = new Set<string>()
    for (const i of this.income) set.add(i.currency)
    for (const t of this.targets) set.add(t.currency)
    const list = [...set].sort()
    return list.length ? list : [this.settings.baseCurrency]
  }

  private inc(type?: IncomeType | null, currency?: string | null) {
    return this.income.filter((i) => (!type || i.type === type) && (!currency || i.currency === currency))
  }

  paymentsOf(entryId: string) {
    return this.payments.get(entryId) ?? []
  }

  /** Collected income = actual payments by payment date (never expected / invoiced amounts). */
  collected(r: Range, type?: IncomeType | null, currency?: string | null, pred?: (i: RIncome) => boolean) {
    let sum = 0
    for (const i of this.inc(type, currency)) {
      if (i.status === "cancelled" || (pred && !pred(i))) continue
      for (const p of this.paymentsOf(i.id)) if (inRange(p.date, r)) sum += p.amount
    }
    return round2(sum)
  }

  /** Proposed / expected: amount of entries currently in that status, by income date. */
  byStatus(status: "proposed" | "expected", r: Range, type?: IncomeType | null, currency?: string | null) {
    return round2(
      this.inc(type, currency)
        .filter((i) => i.status === status && inRange(i.incomeDate, r))
        .reduce((a, i) => a + i.amount, 0),
    )
  }

  isInvoiced(i: RIncome) {
    return i.status === "invoiced" || i.status === "partly_paid" || i.status === "paid"
  }

  invoiceDateOf(i: RIncome) {
    return i.invoiceDate ?? i.incomeDate
  }

  invoiced(r: Range, type?: IncomeType | null, currency?: string | null) {
    return round2(
      this.inc(type, currency)
        .filter((i) => this.isInvoiced(i) && inRange(this.invoiceDateOf(i), r))
        .reduce((a, i) => a + i.amount, 0),
    )
  }

  /** Invoiced minus payments received up to `asOf` (never below zero per invoice). */
  outstanding(asOf: ISODate, type?: IncomeType | null, currency?: string | null) {
    let total = 0
    for (const i of this.inc(type, currency)) {
      if (!this.isInvoiced(i) || this.invoiceDateOf(i) > asOf) continue
      const paid = this.paymentsOf(i.id)
        .filter((p) => p.date <= asOf)
        .reduce((a, p) => a + p.amount, 0)
      total += Math.max(i.amount - paid, 0)
    }
    return round2(total)
  }

  pendingInvoices(asOf: ISODate, type?: IncomeType | null, currency?: string | null) {
    return this.inc(type, currency).filter((i) => {
      if (!this.isInvoiced(i) || this.invoiceDateOf(i) > asOf) return false
      const paid = this.paymentsOf(i.id)
        .filter((p) => p.date <= asOf)
        .reduce((a, p) => a + p.amount, 0)
      return i.amount - paid > 0.005
    }).length
  }

  /**
   * Target for a range, prorated by calendar days of overlap (inclusive), so a week gets 7/30 of a 30-day month's
   * target, a month inside a quarter gets its share of the quarter, and a full period gets exactly its target.
   * Month targets are used for an income type + currency when any month target overlaps the range; quarter / year
   * targets only when none does. For all income (type omitted): "all" targets if any overlap, otherwise the sum of
   * per-type targets.
   */
  target(r: Range, type?: IncomeType | null, currency?: string | null): number {
    const dayMs = 86_400_000
    const day = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / dayMs
    const endOf = (t: RTarget) => {
      const [y, m] = [+t.periodStart.slice(0, 4), +t.periodStart.slice(5, 7) - 1]
      const months = t.periodType === "year" ? 12 : t.periodType === "quarter" ? 3 : 1
      return Date.UTC(y, m + months, 1) / dayMs - 1
    }
    const rFrom = day(r.from),
      rTo = day(r.to)
    const share = (t: RTarget) => {
      const s = day(t.periodStart),
        e = endOf(t)
      const overlap = Math.min(e, rTo) - Math.max(s, rFrom) + 1
      return overlap > 0 ? (t.amount * overlap) / (e - s + 1) : 0
    }
    const overlapping = (t: RTarget) => share(t) > 0 && (!currency || t.currency === currency)
    const forType = (tt: IncomeType | "all") => {
      const list = this.targets.filter((t) => t.incomeType === tt && overlapping(t))
      const months = list.filter((t) => t.periodType === "month")
      return (months.length ? months : list).reduce((a, t) => a + share(t), 0)
    }
    if (type) return round2(forType(type))
    const all = forType("all")
    if (all) return round2(all)
    return round2((["candidate", "employer", "hr_service"] as IncomeType[]).reduce((a, t) => a + forType(t), 0))
  }

  fxRate(currency: string, asOf: ISODate): number | null {
    const base = this.settings.baseCurrency
    if (currency === base) return 1
    const rows = this.fx
      .filter((x) => x.from === currency && x.to === base && x.verified && (x.source ?? "").trim() && x.effectiveFrom <= asOf)
      .sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? -1 : 1))
    return rows.length ? rows[rows.length - 1].rate : null
  }

  /** Combine several currencies into the base currency, or explain why not. */
  combined(values: Record<string, number>, asOf: ISODate): { total: number | null; note: string } {
    const base = this.settings.baseCurrency
    let total = 0
    const missing: string[] = []
    for (const [cur, v] of Object.entries(values)) {
      if (!v) continue
      const rate = this.fxRate(cur, asOf)
      if (rate === null) missing.push(cur)
      else total += v * rate
    }
    if (missing.length) return { total: null, note: `Not combined – no verified ${missing.join("/")}→${base} exchange rate.` }
    return { total: round2(total), note: base }
  }

  owners(types: LeadType[]) {
    return [...new Set(this.leads.filter((l) => types.includes(l.type) && l.assignedTo).map((l) => l.assignedTo!))].sort()
  }
}
