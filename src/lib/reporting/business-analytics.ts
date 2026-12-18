/**
 * Business performance analytics for the Reports page: enquiries filtered by date range,
 * lead source (Google / Meta / Other) and current stage. Pure -- the page loads the leads,
 * this decides what the filter means, so the rules are unit-tested.
 */
import { LEAD_TYPE_LABEL, PLATFORM_LABEL, type LeadType, type Platform } from "@/lib/domain"

export type AnalyticsLead = {
  leadType: string
  platform: string
  sourceName: string | null
  stageLabel: string
  stageCategory: string
  enquiryDate: string
}

export type AnalyticsFilters = {
  from: string
  to: string
  /** Platform value ("google" | "meta" | "other") or "all". */
  source: string
  /** Current stage label or "all". */
  stage: string
}

export function filterAnalyticsLeads(rows: readonly AnalyticsLead[], f: AnalyticsFilters): AnalyticsLead[] {
  return rows.filter(
    (r) =>
      r.enquiryDate >= f.from &&
      r.enquiryDate <= f.to &&
      (f.source === "all" || r.platform === f.source) &&
      (f.stage === "all" || r.stageLabel === f.stage),
  )
}

const countBy = (rows: readonly AnalyticsLead[], key: (r: AnalyticsLead) => string) => {
  const map = new Map<string, number>()
  for (const r of rows) map.set(key(r), (map.get(key(r)) ?? 0) + 1)
  return [...map.entries()].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
}

export function summariseAnalytics(rows: readonly AnalyticsLead[], f: AnalyticsFilters) {
  const filtered = filterAnalyticsLeads(rows, f)
  const won = filtered.filter((r) => r.stageCategory === "won").length
  const lost = filtered.filter((r) => r.stageCategory === "lost").length
  return {
    total: filtered.length,
    won,
    lost,
    open: filtered.length - won - lost,
    /** Share of the filtered enquiries now at a won stage (current stage, not reached-in-period). */
    conversionPct: filtered.length ? Math.round((won / filtered.length) * 1000) / 10 : null,
    bySource: countBy(filtered, (r) => PLATFORM_LABEL[r.platform as Platform] ?? r.platform),
    bySourceName: countBy(filtered, (r) => r.sourceName ?? "Source not recorded"),
    byStage: countBy(filtered, (r) => r.stageLabel),
    byType: countBy(filtered, (r) => LEAD_TYPE_LABEL[r.leadType as LeadType] ?? r.leadType),
  }
}
