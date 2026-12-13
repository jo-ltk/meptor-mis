/** Resolve the week / month selected for the Weekly and Monthly MIS (shared by pages and exports). */
import { addDays, addMonths, isISODate, monthStart, previousWeek, weekRange, type ISODate } from "@/lib/dates"

export function resolveWeek(param: string | undefined, today: ISODate, weekStartDay: number) {
  // Default: the last complete week.
  const range = param && isISODate(param) ? weekRange(param, weekStartDay) : previousWeek(today, weekStartDay)
  const next = addDays(range.to, 1)
  return { range, prev: addDays(range.from, -7), next: next <= today ? next : null }
}

export function resolveMonth(param: string | undefined, today: ISODate) {
  // Default: the previous complete month. Accepts YYYY-MM or YYYY-MM-DD.
  const p = param && /^\d{4}-\d{2}$/.test(param) ? `${param}-01` : param
  const month = p && isISODate(p) ? monthStart(p) : addMonths(monthStart(today), -1)
  const next = addMonths(month, 1)
  return { month, prev: addMonths(month, -1).slice(0, 7), next: next <= today ? next.slice(0, 7) : null }
}
