/**
 * Reads the monthly spend out of a report downloaded from Google Ads or Meta Ads Manager. Pure: rows in, one amount per month out.
 * It never guesses: a total that covers several months, another currency or the other platform's file is refused with what to do.
 */
import type { ISODate } from "@/lib/dates"
import { PAID_PLATFORM_LABEL } from "@/lib/domain"

type Platform = "google" | "meta"
/** `part`: the report itself says that it covers only these days of the month. */
export type ReportMonth = { month: string; amount: number; part?: { from: ISODate; to: ISODate } }
export type ReportResult = { ok: true; months: ReportMonth[] } | { ok: false; error: string }

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
const pad = (n: number) => String(n).padStart(2, "0")
const lastDay = (month: string) => `${month}-${pad(new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7), 0)).getUTCDate())}`
const text = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? "").trim())

/** The dates (or whole months) written in a cell, in the order they appear. 03/04/2026 can be read two ways, so it is not read. */
function datesIn(value: unknown): { from: ISODate; to: ISODate }[] {
  const out: { at: number; from: ISODate; to: ISODate }[] = []
  const s = text(value).toLowerCase()
  const add = (at: number, y: string, m: number, d?: string) => {
    if (m < 1 || m > 12 || (d && (+d < 1 || +d > 31))) return
    const month = `${y}-${pad(m)}`
    out.push({ at, from: `${month}-${d ? pad(+d) : "01"}`, to: d ? `${month}-${pad(+d)}` : lastDay(month) })
  }
  for (const m of s.matchAll(/\b(20\d\d)-(\d\d)(?:-(\d\d))?\b/g)) add(m.index, m[1], +m[2], m[3])
  const name = `(${MONTHS.join("|")})[a-z]*\\.?`
  for (const m of s.matchAll(new RegExp(`\\b(?:(\\d{1,2})\\s+)?${name}\\s+(?:(\\d{1,2}),?\\s+)?(20\\d\\d)\\b`, "g")))
    add(m.index, m[4], MONTHS.indexOf(m[2]) + 1, m[1] ?? m[3])
  return out.sort((a, b) => a.at - b.at)
}
const span = (value: unknown, end: unknown = "") => {
  const dates = [...datesIn(value), ...datesIn(end)]
  return dates.length ? { from: dates[0].from, to: dates[dates.length - 1].to } : null
}

function amountOf(value: unknown): number | null {
  if (typeof value === "number") return value
  const s = text(value).replace(/[^\d.,-]/g, "")
  if (!/\d/.test(s)) return null
  // 1.234,56 as European accounts print it.
  const n = Number(/^-?\d{1,3}(\.\d{3})*,\d{1,2}$/.test(s) ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, ""))
  return Number.isFinite(n) ? n : null
}

const SPEND: Record<Platform, RegExp> = { google: /^cost$/i, meta: /^amount spent(?: \(([a-z]{3})\))?$/i }
const HOW: Record<Platform, string> = {
  google: "In Google Ads open Campaigns, choose Segment → Time → Month, then download the report.",
  meta: "In Ads Manager choose Breakdown → By time → Month, then export the table.",
}

export function readAdsReport(rows: unknown[][], platform: Platform, currency: string): ReportResult {
  const label = PAID_PLATFORM_LABEL[platform]
  const no = (error: string): ReportResult => ({ ok: false, error })
  const headerOf = (p: Platform) =>
    rows.slice(0, 40).findIndex((r) => r.some((c) => SPEND[p].test(text(c))) && r.filter((c) => text(c)).length > 1)
  const at = headerOf(platform)
  if (at < 0) {
    const other = platform === "google" ? "meta" : "google"
    return headerOf(other) >= 0
      ? no(`This is a ${PAID_PLATFORM_LABEL[other]} report. Drop it on the ${PAID_PLATFORM_LABEL[other]} page.`)
      : no(`No spend column was found. This has to be a report downloaded from ${label}. ${HOW[platform]}`)
  }
  const heads = rows[at].map((c) => text(c).slice(0, 200).toLowerCase())
  const column = (test: RegExp) => heads.findIndex((h) => test.test(h))
  const spend = column(SPEND[platform])
  const currencyAt = column(/^currency( code)?$/)
  const timeAt = column(/^(month|day|date|week)$/)
  const startAt = column(/^reporting starts$/)
  const endAt = column(/^reporting ends$/)
  const nameAt = column(/\b(campaign|ad set|ad group|account|ad)\b(?!.*(status|type|id|delivery|budget))/)

  const body = rows.slice(at + 1).filter((r) => amountOf(r[spend]) !== null)
  const isTotal = (r: unknown[]) => r.some((c) => /^total(:|$)/i.test(text(c)))
  const named = nameAt >= 0 && body.some((r) => text(r[nameAt]))
  // Google adds "Total: …" lines and Meta a summary line without a name: counting them too would double the spend.
  const lines = body.filter((r) => !isTotal(r) && !(named && !text(r[nameAt])))
  const used = lines.length ? lines : body.slice(0, 1)
  if (!used.length) return no(`This report has no spend in it. ${HOW[platform]}`)

  const inHeader = SPEND[platform].exec(text(rows[at][spend]))?.[1]
  const other = [inHeader, ...used.map((r) => (currencyAt >= 0 ? text(r[currencyAt]) : ""))].find(
    (c) => c && /^[a-z]{3}$/i.test(c) && c.toUpperCase() !== currency.toUpperCase(),
  )
  if (other)
    return no(`This report is in ${other.toUpperCase()}, but your workspace counts in ${currency}. Type the amount in ${currency} instead.`)

  // The dates of the whole report stand above the headings (Google) or in every row (Meta).
  const whole =
    rows
      .slice(0, at)
      .map((r) => span(r.map(text).join(" ")))
      .find(Boolean) ?? null
  const months = new Map<string, ReportMonth>()
  for (const r of used) {
    const own = timeAt >= 0 ? span(r[timeAt]) : null
    const when = own ?? (startAt >= 0 ? span(r[startAt], endAt >= 0 ? r[endAt] : "") : null) ?? whole
    if (!when) return no(`The report does not say which month the spend belongs to. ${HOW[platform]}`)
    const month = when.from.slice(0, 7)
    if (when.to.slice(0, 7) !== month) return no(`This report has one total for several months. ${HOW[platform]}`)
    const partial = !own && (when.from !== `${month}-01` || when.to !== lastDay(month))
    const sum = (months.get(month)?.amount ?? 0) + amountOf(r[spend])!
    months.set(month, { month, amount: sum, ...(partial ? { part: when } : {}) })
  }
  const found = [...months.values()].map((m) => ({ ...m, amount: Math.round(m.amount * 100) / 100 })).filter((m) => m.amount > 0)
  return found.length
    ? { ok: true, months: found.sort((a, b) => b.month.localeCompare(a.month)) }
    : no("The spend in this report is 0, so there is nothing to save.")
}
