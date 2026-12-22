import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { formatAuditValue } from "@/lib/audit-format"
import { formatDate, formatDateTime, formatDayTick, formatLongDate, formatRange, formatRangeShort, parseDate, showValue } from "@/lib/dates"

// Round 8, bug 5: every date a person reads is dd/mm/yyyy. Values for machines (forms, links, sorting) stay ISO.
describe("dates read dd/mm/yyyy", () => {
  const at = new Date("2026-12-19T08:15:00Z")

  it("formats dates, times and ranges the same way", () => {
    expect(formatDate("2026-12-09")).toBe("09/12/2026")
    // 20:00 UTC is already the next day in India.
    expect(formatDate(new Date("2026-12-18T20:00:00Z"))).toBe("19/12/2026")
    expect(formatDateTime(at)).toMatch(/^19\/12\/2026, 1:45/)
    expect(formatLongDate("2026-11-18")).toBe("Wednesday, 18/11/2026")
    expect(formatRange({ from: "2026-12-21", to: "2026-12-27" })).toBe("21/12/2026 – 27/12/2026")
    expect(formatRangeShort({ from: "2026-12-21", to: "2026-12-21" })).toBe("21/12/2026")
    expect(formatRangeShort({ from: "2026-12-21", to: "2026-12-27" })).toBe("21/12/2026 – 27/12/2026")
    expect(formatDayTick("2026-12-09")).toBe("09 Dec")
  })

  it("shows stored before/after values and activity details as dates", () => {
    expect(showValue("2026-12-09")).toBe("09/12/2026")
    expect(showValue(at.toISOString())).toContain("19/12/2026")
    expect(showValue("Ref 2026-12-09")).toBe("Ref 2026-12-09")
    expect(showValue(12)).toBe("12")
    expect(formatAuditValue("2026-12-09")).toBe("09/12/2026")
    expect(formatAuditValue(at.toISOString())).toContain("19/12/2026")
  })

  it("an exported date can be imported again", () => {
    expect(JSON.stringify(parseDate(formatDate("2026-12-09"), "DMY"))).toContain("2026-12-09")
  })
})

describe("no screen, export or email writes a date its own way", () => {
  const files = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name).replace(/\\/g, "/")] : [],
    )
  const lines = files("src").flatMap((file) =>
    readFileSync(file, "utf8")
      .split(/\r?\n/)
      .map((text, i) => ({ file, at: `${file}:${i + 1}`, text: text.trim() })),
  )
  const find = (pattern: RegExp, allowed: (l: { file: string; text: string }) => boolean) =>
    lines.filter((l) => pattern.test(l.text) && !allowed(l)).map((l) => `${l.at} ${l.text}`)

  it("uses the shared formatters instead of the browser's", () => {
    expect(
      find(/toLocaleDateString\(|dateStyle:|month: ?"(short|long|2-digit|numeric)"/, ({ file, text }) =>
        // The formatters themselves, the calendar's month names, ISO values for forms ("en-CA"), a weekday name, a whole month's name.
        ["src/lib/dates.ts", "src/components/ui/calendar.tsx"].includes(file) ||
        text.includes('"en-CA"') ||
        (text.includes("weekday:") && text.includes("formatDate(")) ||
        (/month: ?"(short|long)", year:/.test(text) && !text.includes("day:")),
      ),
    ).toEqual([])
  })

  it("does not put an ISO date straight on the page", () => {
    expect(find(/>\s*\{[\w.?!]*(Date|At|today|periodStart|periodEnd)\}/, () => false)).toEqual([])
    expect(find(/^\{[\w.?!]*(Date|today|periodStart|periodEnd)\}$/, () => false)).toEqual([])
    expect(find(/(title|description|label|subtitle|message|eyebrow)[=:] ?\{?`[^`]*\$\{[\w.?!]*(Date|today|\.from|\.to)\}/, () => false)).toEqual([])
  })

  it("uses no browser date box, which follows the computer's own format", () => {
    expect(find(/type="(date|month|week|datetime-local)"/, ({ file, text }) => file.endsWith(".css") || text.startsWith("*") || /^(\/\/|\{\/\*)/.test(text))).toEqual([])
  })
})
