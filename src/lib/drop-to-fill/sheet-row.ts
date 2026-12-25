/** One row of an Excel or CSV sheet as form values, matched by the same headings as the bulk import. Pure, client-safe. */
import { parseDate } from "@/lib/dates"
import { FIELDS, suggestMapping } from "@/lib/imports/fields"
import { plainAmount } from "./find"
import { section, type SectionId, type Sheet } from "./sections"

export type Choice = { value: string; label: string }
type Row = Sheet["rows"][number]

const plain = (v: string) => v.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "")
/** The option staff could have picked themselves, by its value or its name. */
export const optionFor = (choices: readonly Choice[] | undefined, said: string) =>
  choices?.find((c) => c.value === said || plain(c.label) === plain(said))

const cellText = (v: unknown) =>
  v == null ? "" : typeof v === "string" && /^\d{4}-\d{2}-\d{2}T/.test(v) ? v.slice(0, 10) : String(v).trim()

/** "Phone: 98470 …" line by line, for the same reader that reads a pasted message. */
export const rowText = (sheet: Sheet, row: Row) =>
  sheet.headers.flatMap((h) => (cellText(row[h]) ? [`${h}: ${cellText(row[h])}`] : [])).join("\n")

/** What tells one row from the next in the list to choose from. */
export function rowName(sheet: Sheet, row: Row) {
  const cells = sheet.headers.map((h) => cellText(row[h])).filter((c) => c && !/^\d{1,4}$/.test(c))
  return cells.slice(0, 3).join(" · ").slice(0, 90) || "Empty row"
}

export function rowValues(id: SectionId, sheet: Sheet, row: Row, choices: Record<string, readonly Choice[]> = {}): Record<string, string> {
  const rule = section(id).sheet
  if (!rule) return {}
  const map = suggestMapping(rule.type, sheet.headers)
  return Object.fromEntries(
    Object.entries(rule.columns).flatMap(([column, field]) => {
      const raw = map[column] ? row[map[column]] : null
      const text = cellText(raw)
      if (!text) return []
      const type = FIELDS[rule.type].find((f) => f.key === column)?.type
      const value =
        type === "date"
          ? parseDate(raw)
          : type === "number"
            ? plainAmount(
                (typeof raw === "number" ? String(Math.round(raw * 100) / 100) : text).replace(/^(?:₹|rs\.?|inr)\s*|\s*\/-$/gi, ""),
              )
            : choices[field]
              ? optionFor(choices[field], text)?.value
              : text
      return value ? [[field, value]] : []
    }),
  )
}
