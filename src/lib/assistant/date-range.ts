/** Dates written in a question: "21–27 Dec", "21 Dec to 3 Jan", "Dec 21-27", "21/12/2026 - 27/12/2026", "on 22 Dec". Pure. */
import { addDays, isISODate, type ISODate } from "@/lib/dates"

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
const M = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)"
const DAY = "(\\d{1,2})(?:st|nd|rd|th)?"
const YEAR = "(?:,?\\s+(\\d{4}))?"
const TO = "\\s*(?:-|–|—|to|till|until|and|through)\\s*"
const re = (s: string) => new RegExp(`\\b${s}\\b`, "i")
const iso = (y: number, m: number, d: number): ISODate | null => {
  const v = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`
  return isISODate(v) ? v : null
}
const month = (t: string) => MONTHS.indexOf(t.slice(0, 3).toLowerCase()) + 1

const ISO_RANGE = re(`(\\d{4}-\\d{2}-\\d{2})(?:${TO}(\\d{4}-\\d{2}-\\d{2}))?`)
const DMY = "(\\d{1,2})[/.](\\d{1,2})[/.](\\d{4})"
const DMY_RANGE = re(`${DMY}(?:${TO}${DMY})?`)
const TWO_MONTHS = re(`${DAY}\\s+(?:of\\s+)?${M}${YEAR}${TO}${DAY}\\s+(?:of\\s+)?${M}${YEAR}`)
const ONE_MONTH = re(`${DAY}(?:${TO}${DAY})?\\s+(?:of\\s+)?${M}${YEAR}`)
const MONTH_FIRST = re(`${M}\\s+${DAY}(?:${TO}${DAY})?${YEAR}`)

/** The range and the words that named it; null when the question names no exact dates. */
export function datesInQuestion(question: string, today: ISODate): { from: ISODate; to: ISODate; text: string } | null {
  const thisYear = Number(today.slice(0, 4))
  const done = (from: ISODate | null, to: ISODate | null, text: string) => (from && to && from <= to ? { from, to, text } : null)
  /** Without a year it is this year's, or last year's when that is still more than a month away. */
  const near = (m1: number, d1: number, m2: number, d2: number, year: string | undefined, text: string) => {
    const wraps = m2 < m1 ? 1 : 0
    const at = (y: number) => done(iso(y, m1, d1), iso(y + wraps, m2, d2), text)
    if (year) return at(Number(year) - wraps)
    const r = at(thisYear)
    return r && r.from > addDays(today, 31) ? at(thisYear - 1) : r
  }
  let m = ISO_RANGE.exec(question)
  if (m) return done(isISODate(m[1]) ? m[1] : null, isISODate(m[2] ?? m[1]) ? (m[2] ?? m[1]) : null, m[0])
  m = DMY_RANGE.exec(question)
  if (m) {
    const from = iso(+m[3], +m[2], +m[1])
    return done(from, m[4] ? iso(+m[6], +m[5], +m[4]) : from, m[0])
  }
  m = TWO_MONTHS.exec(question)
  if (m) {
    if (m[3] && m[6]) return done(iso(+m[3], month(m[2]), +m[1]), iso(+m[6], month(m[5]), +m[4]), m[0])
    return near(month(m[2]), +m[1], month(m[5]), +m[4], m[6], m[0])
  }
  m = ONE_MONTH.exec(question)
  if (m) return near(month(m[3]), +m[1], month(m[3]), +(m[2] ?? m[1]), m[4], m[0])
  m = MONTH_FIRST.exec(question)
  if (m) return near(month(m[1]), +m[2], month(m[1]), +(m[3] ?? m[2]), m[4], m[0])
  return null
}
