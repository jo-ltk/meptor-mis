/** Display formatting (client-safe). Indian digit grouping for INR; each currency shown separately. */
import { numberFormat } from "./intl"

export function formatInt(n: number | null | undefined) {
  if (n === null || n === undefined || Number.isNaN(n)) return "—"
  return numberFormat({ maximumFractionDigits: 0 }).format(n)
}

export function formatMoney(n: number | null | undefined, currency?: string, opts: { compact?: boolean } = {}) {
  if (n === null || n === undefined || Number.isNaN(n)) return "—"
  // Whole amounts stay whole; an amount with paise shows them (₹0.01 used to read as ₹0).
  const paise = !opts.compact && Math.abs(n - Math.round(n)) > 1e-6
  try {
    return numberFormat({
      style: currency ? "currency" : "decimal",
      currency: currency || undefined,
      notation: opts.compact ? "compact" : "standard",
      minimumFractionDigits: paise ? 2 : 0,
      maximumFractionDigits: opts.compact ? 2 : paise ? 2 : 0,
    }).format(n)
  } catch {
    return `${currency ?? ""} ${numberFormat().format(n)}`.trim()
  }
}

export function formatPct(n: number | null | undefined) {
  if (n === null || n === undefined || Number.isNaN(n)) return "—"
  return `${n.toFixed(1)}%`
}

export function formatValue(v: number | null | undefined, fmt: "int" | "money" | "pct" | "text") {
  if (fmt === "pct") return formatPct(v)
  if (fmt === "money") return v === null || v === undefined ? "—" : numberFormat({ maximumFractionDigits: 2 }).format(v)
  if (fmt === "text") return ""
  return formatInt(v)
}

/** The first character of a word. word[0] is half of an emoji, which the server and the browser write differently: React then draws the whole page again. */
export const firstLetter = (word = "") => [...word][0] ?? ""

/** "AN" for "Anjali Nair": what stands in a person's round badge. */
export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => firstLetter(p).toUpperCase())
    .join("") || "?"

export function timeAgo(at: number | string) {
  const mins = Math.round((Date.now() - new Date(at).getTime()) / 60000)
  if (mins < 1) return "just now"
  if (mins < 60) return `${mins} min ago`
  const hours = Math.round(mins / 60)
  if (hours < 24) return `${hours} h ago`
  const days = Math.round(hours / 24)
  return days === 1 ? "yesterday" : `${days} days ago`
}

/** Signed percentage with a true minus: +8.4% · −3.1% · 0.0%. */
export function formatSignedPct(n: number | null | undefined) {
  if (n === null || n === undefined || Number.isNaN(n)) return "—"
  const v = Math.abs(n) < 0.05 ? 0 : n
  return `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)}%`
}

/** Percentage change between two values; null when it cannot be computed (no previous value or previous = 0). */
export function pctChange(current: number | null | undefined, previous: number | null | undefined) {
  if (current === null || current === undefined || previous === null || previous === undefined || previous === 0) return null
  return ((current - previous) / previous) * 100
}

/** "Showing 6 of 6 batches". One string, so the spaces can never be lost between separately rendered pieces. */
export function showingLabel(shown: number | string, total: number, noun = "") {
  return `Showing ${typeof shown === "number" ? formatInt(shown) : shown} of ${formatInt(total)}${noun ? ` ${noun}` : ""}`
}

/**
 * The one pagination label, everywhere: "Showing 1–50 of 163 records".
 * Pagers used to mix "Showing 50", "Showing 50 on this page, 163 in total" and "Showing 1–50 of 163"
 * (with and without the noun), so the same list read three ways. `start` is the 0-based position of
 * the first row when known; without it a later keyset page says how many are on this page, in the
 * same words. Without a total (history panels) the range still shows when the page starts the list.
 */
export function pagerLabel({
  shown,
  total,
  start,
  laterPage = false,
}: {
  shown: number
  total?: number
  start?: number
  laterPage?: boolean
}): string {
  const noun = (n: number) => (n === 1 ? "record" : "records")
  if (total !== undefined) {
    if (start !== undefined && shown > 0)
      return showingLabel(`${formatInt(start + 1)}–${formatInt(start + shown)}`, total, noun(total))
    if (laterPage) return `Showing ${formatInt(shown)} ${noun(shown)} on this page of ${formatInt(total)} ${noun(total)}`
    return showingLabel(shown, total, noun(total))
  }
  if (!laterPage && shown > 0) return `Showing ${formatInt(1)}–${formatInt(shown)} ${noun(shown)}`
  return `Showing ${formatInt(shown)} ${noun(shown)} on this page`
}

/** "Page 1 of 2". `page` starts at 1 and never reads past the last page. */
export function pageLabel(page: number, pages: number) {
  const last = Math.max(1, pages)
  return `Page ${formatInt(Math.min(Math.max(1, page), last))} of ${formatInt(last)}`
}
