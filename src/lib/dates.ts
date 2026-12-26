/**
 * Calendar-date helpers. All business dates are plain ISO dates ("YYYY-MM-DD") interpreted in the
 * reporting time zone (default Asia/Kolkata, which has no daylight saving). Using strings avoids
 * time-zone drift between the browser, the server and PostgreSQL `date` columns.
 *
 * Port of frappe-hr/apps/meptor_mis/meptor_mis/mis/periods.py.
 */

import { dateFormat } from "./intl"

export type ISODate = string

/** The organisation's default zone: every stored timestamp is a UTC instant, shown in IST unless a page passes its org zone. */
export const DEFAULT_TIME_ZONE = "Asia/Kolkata"
export type Range = { from: ISODate; to: ISODate }
/** India is always 5:30 ahead of UTC. */
const IST_MS = 330 * 60_000

const ISO_RE = /^\d{4}-\d{2}-\d{2}$/

export function isISODate(v: unknown): v is ISODate {
  if (typeof v !== "string" || !ISO_RE.test(v)) return false
  const d = new Date(v + "T00:00:00Z")
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v
}

function toUTC(d: ISODate): Date {
  return new Date(d + "T00:00:00Z")
}
function fromUTC(d: Date): ISODate {
  return d.toISOString().slice(0, 10)
}

/** Today in the reporting time zone. An empty/unknown zone falls back to IST, never to the server's zone (UTC in production). */
export function today(timeZone: string = DEFAULT_TIME_ZONE, now: Date = new Date()): ISODate {
  // Worked out, not asked from the browser: its first date formatter takes 30 ms or more to get ready, on every page.
  if (!timeZone || timeZone === DEFAULT_TIME_ZONE) return fromUTC(new Date(now.getTime() + IST_MS))
  const partsIn = (zone: string) => dateFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now)
  let parts: Intl.DateTimeFormatPart[]
  try {
    parts = partsIn(timeZone)
  } catch {
    parts = partsIn(DEFAULT_TIME_ZONE)
  }
  const get = (t: string) => parts.find((p) => p.type === t)?.value
  return `${get("year")}-${get("month")}-${get("day")}`
}

export function addDays(d: ISODate, n: number): ISODate {
  const x = toUTC(d)
  x.setUTCDate(x.getUTCDate() + n)
  return fromUTC(x)
}

export function addMonths(d: ISODate, n: number): ISODate {
  const x = toUTC(d)
  const day = x.getUTCDate()
  x.setUTCDate(1)
  x.setUTCMonth(x.getUTCMonth() + n)
  const last = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).getUTCDate()
  x.setUTCDate(Math.min(day, last))
  return fromUTC(x)
}

/** ISO weekday: 1 = Monday … 7 = Sunday. */
export function isoWeekday(d: ISODate): number {
  const w = toUTC(d).getUTCDay()
  return w === 0 ? 7 : w
}

export function daysBetween(a: ISODate, b: ISODate): number {
  return Math.round((toUTC(b).getTime() - toUTC(a).getTime()) / 86400000)
}

/** 7-day reporting week containing d. weekStartDay: 1 = Monday (default) … 7 = Sunday. */
export function weekRange(d: ISODate, weekStartDay = 1): Range {
  const offset = (isoWeekday(d) - weekStartDay + 7) % 7
  const from = addDays(d, -offset)
  return { from, to: addDays(from, 6) }
}

export function previousWeek(d: ISODate, weekStartDay = 1): Range {
  return weekRange(addDays(weekRange(d, weekStartDay).from, -1), weekStartDay)
}

export function monthStart(d: ISODate): ISODate {
  return d.slice(0, 8) + "01"
}

export function monthRange(d: ISODate): Range {
  const from = monthStart(d)
  const x = toUTC(from)
  const last = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0))
  return { from, to: fromUTC(last) }
}

export function previousMonth(d: ISODate): Range {
  return monthRange(addMonths(monthStart(d), -1))
}

/** First day of the financial year containing d (default April). */
export function fiscalYearStart(d: ISODate, fyStartMonth = 4): ISODate {
  const y = Number(d.slice(0, 4))
  const m = Number(d.slice(5, 7))
  const year = m >= fyStartMonth ? y : y - 1
  return `${year}-${String(fyStartMonth).padStart(2, "0")}-01`
}

/** Financial-year quarter containing d (Apr–Jun, Jul–Sep, … for an April FY). */
export function quarterRange(d: ISODate, fyStartMonth = 4): Range {
  const fy = fiscalYearStart(d, fyStartMonth)
  const months = (Number(d.slice(0, 4)) - Number(fy.slice(0, 4))) * 12 + Number(d.slice(5, 7)) - Number(fy.slice(5, 7))
  const from = addMonths(fy, Math.floor(months / 3) * 3)
  return { from, to: monthRange(addMonths(from, 2)).to }
}

export function fiscalYearLabel(d: ISODate, fyStartMonth = 4): string {
  const start = fiscalYearStart(d, fyStartMonth)
  const y = Number(start.slice(0, 4))
  return fyStartMonth === 1 ? `${y}` : `FY ${y}-${String((y + 1) % 100).padStart(2, "0")}`
}

export function inRange(d: ISODate | null | undefined, r: Range): boolean {
  return !!d && d >= r.from && d <= r.to
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

/**
 * "19/12/2026", the one way a calendar date is shown anywhere (pages, messages, exports, PDFs). A plain ISO date is that day; a timestamp (Date or ISO datetime string, stored in
 * UTC) is first converted to the IST calendar day — slicing the UTC string showed the previous day for anything
 * between 00:00 and 05:30 IST (archived/created dates were a day behind every morning).
 */
export function formatDate(d: ISODate | Date | null | undefined, timeZone: string = DEFAULT_TIME_ZONE): string {
  if (!d) return "—"
  const at = d instanceof Date ? d : ISO_RE.test(d) ? null : new Date(d)
  if (at && Number.isNaN(at.getTime())) return "—"
  const iso = at ? today(timeZone, at) : (d as ISODate)
  if (!isISODate(iso)) return "—"
  return iso.split("-").reverse().join("/")
}

/** A stored value for reading: calendar dates and timestamps as dd/mm/yyyy, everything else as it is. For before/after lists of any field. */
export function showValue(v: unknown): string {
  if (v instanceof Date || (typeof v === "string" && /^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/.test(v))) {
    const shown = formatDate(v)
    if (shown !== "—") return shown
  }
  return String(v)
}

/** Chart axis only, where the year has no room: "19 Dec". */
export function formatDayTick(d: ISODate): string {
  return `${d.slice(8, 10)} ${MONTHS[Number(d.slice(5, 7)) - 1]}`
}

/** Hour (0–23) of an instant in a zone; IST when the zone is empty/unknown. Some engines report midnight as 24. */
export function hourInTimeZone(timeZone: string, now: Date): number {
  const hourIn = (zone: string) => Number(dateFormat("en-IN", { hour: "numeric", hourCycle: "h23", timeZone: zone }).format(now)) % 24
  try {
    return hourIn(timeZone || DEFAULT_TIME_ZONE)
  } catch {
    return hourIn(DEFAULT_TIME_ZONE)
  }
}

/** "19/12/2026, 1:45 pm IST" for a stored UTC timestamp; IST unless a zone is passed. */
export function formatDateTime(v: Date | string | null | undefined, timeZone: string = DEFAULT_TIME_ZONE): string {
  if (!v) return "—"
  const d = v instanceof Date ? v : new Date(v)
  if (Number.isNaN(d.getTime())) return "—"
  const fmt = (tz: string) =>
    `${formatDate(d, tz)}, ${dateFormat("en-IN", {
      timeZone: tz,
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
      timeZoneName: "short",
    }).format(d)}`
  try {
    return fmt(timeZone || DEFAULT_TIME_ZONE)
  } catch {
    return fmt(DEFAULT_TIME_ZONE)
  }
}

export function formatMonth(d: ISODate): string {
  return `${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`
}

export function formatRange(r: Range): string {
  return `${formatDate(r.from)} – ${formatDate(r.to)}`
}

/** Months (first days) from the month of `from` through the month of `to`. */
export function monthsBetween(from: ISODate, to: ISODate): ISODate[] {
  const out: ISODate[] = []
  let m = monthStart(from)
  const end = monthStart(to)
  while (m <= end && out.length < 240) {
    out.push(m)
    m = addMonths(m, 1)
  }
  return out
}

export function weeksBetween(from: ISODate, to: ISODate, weekStartDay = 1): Range[] {
  const out: Range[] = []
  let w = weekRange(from, weekStartDay)
  while (w.from <= to && out.length < 520) {
    out.push(w)
    w = weekRange(addDays(w.to, 1), weekStartDay)
  }
  return out
}

// ───────────────────────────── parsing dates from spreadsheets

export type DateFormat = "DMY" | "MDY" | "YMD"

const MONTH_NAMES: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
}

function build(y: number, m: number, d: number): ISODate | null {
  if (y < 100) y += 2000
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1 || d > 31) return null
  const iso = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`
  return isISODate(iso) ? iso : null
}

/** Excel serial date (1900 system) → ISO date. */
export function excelSerialToISO(n: number): ISODate | null {
  if (!Number.isFinite(n) || n < 1 || n > 200000) return null
  const ms = Math.round((n - 25569) * 86400000)
  return fromUTC(new Date(ms))
}

/**
 * Parse a spreadsheet date. Accepts JS Date (from Excel), Excel serial numbers, ISO strings and
 * day/month/year strings in the configured order. Ambiguous dd/mm vs mm/dd is NEVER guessed: the
 * mapping's date format decides.
 */
export function parseDate(value: unknown, format: DateFormat = "DMY"): ISODate | null {
  if (value === null || value === undefined || value === "") return null
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null
    // ExcelJS returns dates as UTC midnight of the calendar date.
    return fromUTC(value)
  }
  if (typeof value === "number") return excelSerialToISO(value)
  const s = String(value).trim()
  if (!s) return null
  // ISO date or ISO datetime
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/)
  if (m?.[1] && m[2] && m[3]) return build(+m[1], +m[2], +m[3])
  // 2026/11/18
  m = s.match(/^(\d{4})[/.](\d{1,2})[/.](\d{1,2})(?:\s.*)?$/)
  if (m?.[1] && m[2] && m[3]) return build(+m[1], +m[2], +m[3])
  // 18/11/2026, 18-11-2026, 18.11.26 (+ optional time)
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:\s.*)?$/)
  if (m?.[1] && m[2] && m[3]) {
    const a = +m[1]
    const b = +m[2]
    const y = +m[3]
    return format === "MDY" ? build(y, a, b) : build(y, b, a)
  }
  // 18 Nov 2026, 18-Nov-2026, 18 November 2026
  m = s.match(/^(\d{1,2})[\s\-/]+([A-Za-z]{3,9})[\s\-/,]+(\d{2,4})$/)
  if (m?.[1] && m[2] && m[3]) {
    const month = MONTH_NAMES[m[2].toLowerCase()]
    if (month) return build(+m[3], month, +m[1])
  }
  // Nov 18, 2026
  m = s.match(/^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{2,4})$/)
  if (m?.[1] && m[2] && m[3]) {
    const month = MONTH_NAMES[m[1].toLowerCase()]
    if (month) return build(+m[3], month, +m[2])
  }
  // Numeric string that is an Excel serial (e.g. CSV exported from Excel without formatting)
  if (/^\d{5}(\.\d+)?$/.test(s)) return excelSerialToISO(Number(s))
  return null
}

export const MONTHS_LONG = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
]
const WEEKDAYS_LONG = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]

/** Display only (hero eyebrow): "Wednesday, 18/11/2026". */
export function formatLongDate(d: ISODate): string {
  return `${WEEKDAYS_LONG[isoWeekday(d) - 1]}, ${formatDate(d)}`
}

/** Display only: "01/10/2026 – 31/10/2026", or the one day "01/10/2026". */
export function formatRangeShort(r: Range): string {
  return r.from === r.to ? formatDate(r.from) : formatRange(r)
}

/** ISO-8601 week number of a date (display only). */
export function isoWeekNumber(d: ISODate): number {
  const t = toUTC(d)
  const day = t.getUTCDay() || 7
  t.setUTCDate(t.getUTCDate() + 4 - day)
  const yearStart = Date.UTC(t.getUTCFullYear(), 0, 1)
  return Math.ceil(((t.getTime() - yearStart) / 86400000 + 1) / 7)
}

/** dd/mm/yyyy text (any separator, or digits alone; also an ISO date) as an ISO date; null when it is not a real date. */
export function typedDay(text: string): ISODate | null {
  if (isISODate(text.trim())) return text.trim()
  const [, d, m, y] = /^\s*(\d{1,2})[\s./-]*(\d{1,2})[\s./-]*(\d{4})\s*$/.exec(text) ?? []
  const iso = y ? `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}` : ""
  return iso && isISODate(iso) ? iso : null
}

/** An ISO date the way it is typed in a form: 05/12/2026. */
export function showTypedDay(iso: string): string {
  return isISODate(iso) ? iso.split("-").reverse().join("/") : ""
}

/** Reads a typed month: "12/2026", "12-2026", "Dec 2026", "2026-12". The value is YYYY-MM; null when it is not a complete month. */
export function typedMonth(text: string): string | null {
  const t = text.trim()
  const iso = /^(\d{4})-(\d{1,2})$/.exec(t)
  const numeric = /^(\d{1,2})[\s./-]*(\d{4})$/.exec(t)
  const named = /^([a-z]{3,9})[\s./,-]*(\d{4})$/i.exec(t)
  const at = named ? MONTHS_LONG.findIndex((n) => n.toLowerCase().startsWith(named[1].toLowerCase())) + 1 : 0
  const [y, m] = iso ? [iso[1], +iso[2]] : numeric ? [numeric[2], +numeric[1]] : named ? [named[2], at] : ["", 0]
  return m >= 1 && m <= 12 ? `${y}-${String(m).padStart(2, "0")}` : null
}

/** A YYYY-MM month the way it is typed in a form: 12/2026. */
export function showTypedMonth(month: string): string {
  return /^\d{4}-\d{2}$/.test(month) ? month.split("-").reverse().join("/") : ""
}
