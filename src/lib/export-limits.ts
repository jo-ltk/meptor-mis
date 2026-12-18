/**
 * Safe-size rules for record exports. A workbook is built in memory (ExcelJS), so an export above EXPORT_MAX_ROWS rows per
 * sheet is refused with a clear message and a way to split it (a date range). Rows are never silently dropped.
 */
import { formatInt } from "@/lib/format"

/**
 * Most rows one export sheet may hold. Measured locally on 2026-12-12 (EXPORT_BENCH=1 tests/export-limits.test.ts,
 * 20 columns): 1,000 rows 0.9 s, 10,000 rows 4.4 s / ~100 MB heap, 50,000 rows 19 s / ~165 MB heap. 25,000 keeps one
 * workbook to roughly 10 s of CPU; larger exports are split by date range.
 */
export const EXPORT_MAX_ROWS = 25_000

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/
const isRealDay = (v: string) =>
  ISO_DAY.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v

/** Optional ?from / ?to (YYYY-MM-DD, inclusive). Both optional; invalid dates or from > to are refused. */
export function parseExportRange(
  from: string | null,
  to: string | null,
): { ok: true; from: string | null; to: string | null } | { ok: false; error: string } {
  const f = from?.trim() || null
  const t = to?.trim() || null
  if (f && !isRealDay(f)) return { ok: false, error: "The start date must be a valid date (YYYY-MM-DD)." }
  if (t && !isRealDay(t)) return { ok: false, error: "The end date must be a valid date (YYYY-MM-DD)." }
  if (f && t && f > t) return { ok: false, error: "The start date must be on or before the end date." }
  return { ok: true, from: f, to: t }
}

/** 413 answer for an export above the safe size: says how many rows there are and how to split the export. */
export function exportTooLarge(rows: number, what: string, dateKind: string) {
  return Response.json(
    {
      error: `This export has ${formatInt(rows)} ${what}, more than the ${formatInt(EXPORT_MAX_ROWS)} one file can safely hold. Export a shorter range of ${dateKind} (add from and to dates) and combine the files.`,
      rows,
      maxRows: EXPORT_MAX_ROWS,
    },
    { status: 413 },
  )
}
