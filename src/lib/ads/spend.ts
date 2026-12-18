/**
 * Ad spend maths for the Google Ads and Meta Ads pages. Pure (no server imports) so it can be unit tested.
 *
 * Spend is entered per calendar month. A report period rarely matches whole months, so each month's spend is spread evenly over its
 * days and only the days inside the period count (a week in March gets 7/31 of March). Whole months come out exact.
 */
import type { ISODate, Range } from "@/lib/dates"

export type SpendRow = { periodStart: ISODate; amount: number }

const DAY_MS = 86_400_000
const utc = (d: ISODate) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)))

function daysInMonth(monthStart: ISODate) {
  const y = Number(monthStart.slice(0, 4)),
    m = Number(monthStart.slice(5, 7))
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

/** Days of the month starting `monthStart` that fall inside `r` (both ends inclusive). */
export function overlapDays(monthStart: ISODate, r: Range) {
  const start = utc(monthStart)
  const end = start + (daysInMonth(monthStart) - 1) * DAY_MS
  const from = Math.max(start, utc(r.from)),
    to = Math.min(end, utc(r.to))
  return to < from ? 0 : Math.round((to - from) / DAY_MS) + 1
}

/** Spend that belongs to the period, rounded to paise/cents. */
export function spendInRange(rows: SpendRow[], r: Range) {
  let sum = 0
  for (const row of rows) {
    const days = overlapDays(row.periodStart, r)
    if (days) sum += (row.amount * days) / daysInMonth(row.periodStart)
  }
  return Math.round(sum * 100) / 100
}

export type AdMetrics = {
  spend: number
  leads: number
  placements: number
  income: number
  /** Spend ÷ leads. Null when there is no spend or no leads. */
  costPerLead: number | null
  /** Spend ÷ placements (won leads). */
  costPerPlacement: number | null
  /** Collected income ÷ spend, as a multiple (2.5 means ₹2.50 back for every ₹1 spent). */
  returnOnSpend: number | null
}

export function adMetrics(input: { spend: number; leads: number; placements: number; income: number }): AdMetrics {
  const { spend, leads, placements, income } = input
  const ratio = (a: number, b: number) => (a > 0 && b > 0 ? Math.round((a / b) * 100) / 100 : null)
  return {
    ...input,
    costPerLead: ratio(spend, leads),
    costPerPlacement: ratio(spend, placements),
    returnOnSpend: ratio(income, spend),
  }
}
