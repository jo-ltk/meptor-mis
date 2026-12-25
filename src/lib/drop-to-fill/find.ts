/** The small finders every section shares: amounts, dates, references. Pure, client-safe and local: nothing is sent anywhere. */
import { parseDate, today as todayIn } from "@/lib/dates"

const UNIT: Record<string, number> = { k: 1e3, thousand: 1e3, lakh: 1e5, lakhs: 1e5, lac: 1e5, lacs: 1e5, cr: 1e7, crore: 1e7, crores: 1e7 }
const UNITS = Object.keys(UNIT)
  .sort((a, b) => b.length - a.length)
  .join("|")
const NUMBER = String.raw`\d[\d,]*(?:\.\d+)?`
const AMOUNT = new RegExp(
  String.raw`(?:(?:₹|\brs\b\.?|\binr\b|\brupees\b)[ \t]*[:.]?[ \t]*(${NUMBER})(?:[ \t]*(${UNITS})\b)?|(?<![\w.,/-])(${NUMBER})[ \t]*(${UNITS})\b|(?<![\w.,/-])(${NUMBER})[ \t]*/[-=])`,
  "gi",
)

/** "1.5" + "lakh" -> "150000"; "25,000.50" -> "25000.50". null for more than two decimals or nothing at all. */
export function plainAmount(number: string, unit?: string): string | null {
  const n = number.replace(/,/g, "")
  if (!unit) return /^\d+(?:\.\d{1,2})?$/.test(n) && Number(n) > 0 ? n : null
  const value = Math.round(Number(n) * UNIT[unit.toLowerCase()] * 100) / 100
  return value > 0 ? String(value) : null
}

/** Every amount written as money, in order: "Rs 25,000.50", "₹1.5 lakh", "2 crore", "5000/-". */
export function amountsIn(text: string): { amount: string; index: number; end: number }[] {
  return [...text.matchAll(AMOUNT)].flatMap((m) => {
    const amount = plainAmount(m[1] ?? m[3] ?? m[5], m[2] ?? m[4])
    return amount ? [{ amount, index: m.index, end: m.index + m[0].length }] : []
  })
}

const LABELLED_TOTAL = [
  "grand total|total payable|net payable|amount payable|amount due|balance due|invoice total|total invoice (?:value|amount)|net amount",
  "total amount|amount received|received amount|amount paid",
  "total",
  "amount",
]
/** The amount a document asks for or confirms: its grand total before any other total. */
export function totalIn(text: string): { amount: string; sure: boolean } | null {
  for (const [i, label] of LABELLED_TOTAL.entries()) {
    const re = new RegExp(
      String.raw`(?<!sub[ -]?)\b(?:${label})\b[^\d\n]{0,30}\n?[^\d\n]{0,12}(${NUMBER})(?:[ \t]*(${UNITS})\b)?(?![ \t]*%)`,
      "gi",
    )
    const all = [...text.matchAll(re)].flatMap((m) => plainAmount(m[1], m[2]) ?? [])
    // "Total" can stand above a quantity or in every row; the largest one is the sum.
    if (all.length) return { amount: all.reduce((a, b) => (Number(b) > Number(a) ? b : a)), sure: i < 2 }
  }
  return null
}

const MONTHS = "jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec"
const WRITTEN_DAY = new RegExp(
  String.raw`\b\d{1,2}(?:st|nd|rd|th)?[-/. ]{1,2}(?:\d{1,2}|(?:${MONTHS})[a-z]*)[-/., ]{1,2}\d{2,4}\b|\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}(?:${MONTHS})\d{2,4}\b|\b(?:${MONTHS})[a-z]*\.?\s\d{1,2},?\s\d{4}\b`,
  "gi",
)
/** Full dates as documents print them, day first: 24/12/2026, 24-Dec-26, 24DEC26, 24 December 2026, Dec 24, 2026. */
export function datesIn(text: string): { date: string; index: number }[] {
  return [...text.matchAll(WRITTEN_DAY)].flatMap((m) => {
    const tidy = m[0]
      .replace(/(\d)(?:st|nd|rd|th)\b/i, "$1")
      .replace(new RegExp(`^(\\d{1,2})(${MONTHS})(\\d{2,4})$`, "i"), "$1-$2-$3")
      .replace(/([a-z])\./gi, "$1")
      .replace(/,\s*/g, " ")
      .replace(/\s+/g, " ")
    const date = parseDate(tidy)
    return date ? [{ date, index: m.index }] : []
  })
}
/** The date right after a label such as "Due date". */
export function labelledDate(text: string, label: string): string | undefined {
  const at = new RegExp(String.raw`\b(?:${label})\b[^\d\n]{0,20}\n?[^\d\n]{0,6}`, "i").exec(text)
  if (!at) return undefined
  const from = at.index + at[0].length
  return datesIn(text.slice(from, from + 24)).find((d) => d.index < 10)?.date
}

/** UTR, UPI reference, cheque or transaction number. */
export function referenceIn(text: string): string | undefined {
  const flat = text.replace(/\s+/g, " ")
  return (
    /\b(?:utr|rrn|ref(?:erence)?|txn|transaction|cheque|chq)\b\.?\s*(?:(?:no|id|number|ref)\b)?\.?\s*(?:(?:no|id|number)\b)?\.?\s*[:#-]?\s*([a-z]*\d[a-z0-9]{4,24})\b/i.exec(
      flat,
    )?.[1] ?? /\b(?:upi|neft|imps|rtgs)\s*[:/-]\s*(?:cr\s*[/-]\s*)?([a-z]{0,6}\d[a-z0-9]{8,24})\b/i.exec(flat)?.[1]
  )?.toUpperCase()
}

/**
 * When to follow up, in words or as a date: "call on Friday", "after 3 days", "28/12". Days first (28/12, never 12/28), Indian time, never
 * in the past. `sure` is false when more than one day is named, or only a weekday that is today.
 */
export async function followUpDay(
  text: string,
  today = todayIn(),
): Promise<{ date: string; sure: boolean; index: number; text: string } | null> {
  const { GB } = await import("chrono-node/en")
  // Noon in India, so that "tomorrow" is the same day on every computer.
  const reference = { instant: new Date(`${today}T06:30:00Z`), timezone: 330 }
  const said = text.replace(/\bday after tomorrow\b/gi, "in 2 days").replace(/\btmrw?\b|\btomm?orr?ow\b/gi, "tomorrow")
  const found = GB.parse(said, reference, { forwardDate: true }).flatMap((r) => {
    const s = r.start
    // "2 years ICU" and "in May" name no day.
    if (!s.isCertain("day") && !s.isCertain("weekday")) return []
    const pad = (n: number | null) => String(n).padStart(2, "0")
    const date = `${s.get("year")}-${pad(s.get("month"))}-${pad(s.get("day"))}`
    return date >= today ? [{ date, index: r.index, text: r.text, sure: !(date === today && !/today|tonight|now/i.test(r.text)) }] : []
  })
  if (!found.length) return null
  return { ...found[0], sure: found[0].sure && new Set(found.map((f) => f.date)).size === 1 }
}
