/** Reporting period presets shared by the period selector (client) and pages (server). */
import {
  addDays,
  addMonths,
  fiscalYearStart,
  isISODate,
  monthRange,
  previousMonth,
  previousWeek,
  quarterRange,
  weekRange,
  type ISODate,
  type Range,
} from "@/lib/dates"

export const PRESETS = [
  { value: "this_week", label: "This week" },
  { value: "last_week", label: "Last week" },
  { value: "this_month", label: "This month" },
  { value: "last_month", label: "Last month" },
  { value: "this_quarter", label: "This quarter (FY)" },
  { value: "fytd", label: "Financial year to date" },
  { value: "last_12_months", label: "Last 12 months" },
  { value: "custom", label: "Custom dates" },
] as const
export type Preset = (typeof PRESETS)[number]["value"]

export function presetRange(preset: Preset, today: ISODate, weekStartDay = 1, fyStartMonth = 4): Range {
  switch (preset) {
    case "this_week":
      return weekRange(today, weekStartDay)
    case "last_week":
      return previousWeek(today, weekStartDay)
    case "this_month":
      return monthRange(today)
    case "last_month":
      return previousMonth(today)
    case "this_quarter":
      return quarterRange(today, fyStartMonth)
    case "last_12_months":
      return { from: addDays(addMonths(today, -12), 1), to: today }
    case "fytd":
    default:
      return { from: fiscalYearStart(today, fyStartMonth), to: today }
  }
}

export type SearchParams = Record<string, string | string[] | undefined>

/**
 * The URL query that selects this period on another report page (`period=…`, or `from`/`to` for custom dates), so a KPI that
 * links to a list opens it on the SAME period and the list total matches the figure that was clicked.
 */
export function periodQuery(preset: Preset, range: Range): string {
  const q = new URLSearchParams()
  if (preset === "custom") {
    q.set("period", "custom")
    q.set("from", range.from)
    q.set("to", range.to)
  } else q.set("period", preset)
  return q.toString()
}

export function first(v: string | string[] | undefined) {
  return Array.isArray(v) ? v[0] : v
}

/** Read ?period=…&from=…&to=… into a range (custom dates validated; max 3 years). */
export function rangeFromParams(
  sp: SearchParams,
  today: ISODate,
  weekStartDay = 1,
  fyStartMonth = 4,
  fallback: Preset = "fytd",
): { preset: Preset; range: Range } {
  const from = first(sp.from)
  const to = first(sp.to)
  const p = first(sp.period) as Preset | undefined
  if (
    (p === "custom" || (!p && from && to)) &&
    isISODate(from) &&
    isISODate(to) &&
    from <= to &&
    Number(to.slice(0, 4)) - Number(from.slice(0, 4)) <= 3
  ) {
    return { preset: "custom", range: { from, to } }
  }
  const preset = PRESETS.some((x) => x.value === p) && p !== "custom" ? p! : fallback
  return { preset, range: presetRange(preset, today, weekStartDay, fyStartMonth) }
}
