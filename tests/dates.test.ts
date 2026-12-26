import { describe, expect, it } from "vitest"
import {
  addMonths,
  formatDate,
  formatDateTime,
  hourInTimeZone,
  excelSerialToISO,
  fiscalYearLabel,
  fiscalYearStart,
  isISODate,
  monthRange,
  parseDate,
  previousMonth,
  previousWeek,
  quarterRange,
  today,
  weekRange,
} from "@/lib/dates"
import { presetRange, rangeFromParams } from "@/lib/period"

describe("reporting periods (parity with frappe periods.py)", () => {
  it("weeks start on Monday by default and are configurable (Frappe test_week_range_is_configurable)", () => {
    expect(weekRange("2026-11-18")).toEqual({ from: "2026-11-16", to: "2026-11-22" })
    expect(weekRange("2026-11-18", 7)).toEqual({ from: "2026-11-15", to: "2026-11-21" })
    expect(weekRange("2026-11-16")).toEqual({ from: "2026-11-16", to: "2026-11-22" })
    expect(weekRange("2026-11-22")).toEqual({ from: "2026-11-16", to: "2026-11-22" })
    expect(previousWeek("2026-11-18")).toEqual({ from: "2026-11-09", to: "2026-11-15" })
  })

  it("financial year starts in April; quarters follow the FY (Frappe quarter_range)", () => {
    expect(quarterRange("2026-11-18").from).toBe("2026-10-01")
    expect(quarterRange("2026-11-18").to).toBe("2026-12-31")
    expect(quarterRange("2027-02-10")).toEqual({ from: "2027-01-01", to: "2027-03-31" })
    expect(quarterRange("2026-04-01")).toEqual({ from: "2026-04-01", to: "2026-06-30" })
    expect(fiscalYearStart("2026-03-31")).toBe("2025-04-01")
    expect(fiscalYearStart("2026-04-01")).toBe("2026-04-01")
    expect(fiscalYearStart("2026-11-18", 1)).toBe("2026-01-01")
    expect(fiscalYearLabel("2026-11-18")).toBe("FY 2026-27")
  })

  it("months, including leap years and month-end arithmetic", () => {
    expect(monthRange("2028-02-10")).toEqual({ from: "2028-02-01", to: "2028-02-29" })
    expect(previousMonth("2026-01-15")).toEqual({ from: "2025-12-01", to: "2025-12-31" })
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28")
  })

  it("today is computed in Asia/Kolkata", () => {
    // 2026-11-18 20:00 UTC is already 19 Nov in India.
    expect(today("Asia/Kolkata", new Date("2026-11-18T20:00:00Z"))).toBe("2026-11-19")
    expect(today("Asia/Kolkata", new Date("2026-11-18T18:00:00Z"))).toBe("2026-11-18")
    // Worked out from the fixed 5:30: always the same day as the browser's own calendar for India.
    const own = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" })
    for (let t = Date.UTC(2019, 11, 30); t < Date.UTC(2032, 0, 3); t += 7_517_000 * 11) expect(today("Asia/Kolkata", new Date(t))).toBe(own.format(t))
    for (const t of ["2026-12-31T18:29:59.999Z", "2026-12-31T18:30:00Z", "2028-02-28T18:30:00Z"]) expect(today(undefined, new Date(t))).toBe(own.format(new Date(t)))
  })

  it("period presets and custom ranges", () => {
    expect(presetRange("this_month", "2026-11-18")).toEqual({ from: "2026-11-01", to: "2026-11-30" })
    expect(presetRange("fytd", "2026-11-18")).toEqual({ from: "2026-04-01", to: "2026-11-18" })
    expect(rangeFromParams({ period: "custom", from: "2026-10-01", to: "2026-10-31" }, "2026-11-18").range).toEqual({
      from: "2026-10-01",
      to: "2026-10-31",
    })
    // invalid custom dates fall back to the default preset
    expect(rangeFromParams({ period: "custom", from: "2026-13-01", to: "x" }, "2026-11-18").preset).toBe("fytd")
  })
})

describe("spreadsheet date parsing", () => {
  it("reads Excel dates, serials and ISO", () => {
    expect(parseDate(new Date(Date.UTC(2026, 10, 18)))).toBe("2026-11-18")
    expect(excelSerialToISO(46344)).toBe("2026-11-18")
    expect(parseDate(46344)).toBe("2026-11-18")
    expect(parseDate("2026-11-18")).toBe("2026-11-18")
    expect(parseDate("2026-11-18T10:30:00")).toBe("2026-11-18")
  })
  it("never guesses dd/mm vs mm/dd – the configured format decides", () => {
    expect(parseDate("03/04/2026", "DMY")).toBe("2026-04-03")
    expect(parseDate("03/04/2026", "MDY")).toBe("2026-03-04")
    expect(parseDate("18/11/2026", "MDY")).toBeNull()
    expect(parseDate("18-11-26", "DMY")).toBe("2026-11-18")
  })
  it("reads month names and rejects nonsense", () => {
    expect(parseDate("18 Nov 2026")).toBe("2026-11-18")
    expect(parseDate("18-November-2026")).toBe("2026-11-18")
    expect(parseDate("Nov 18, 2026")).toBe("2026-11-18")
    expect(parseDate("31/02/2026")).toBeNull()
    expect(parseDate("tomorrow")).toBeNull()
    expect(isISODate("2026-02-30")).toBe(false)
  })
})

describe("IST display of stored UTC timestamps", () => {
  it("formatDate converts timestamps to the IST day, plain dates stay as-is", () => {
    // 2026-12-18 20:00 UTC = 19 Dec 01:30 IST: slicing the UTC string showed 18 Dec.
    expect(formatDate("2026-12-18T20:00:00.000Z")).toBe("19/12/2026")
    expect(formatDate(new Date("2026-12-18T20:00:00Z"))).toBe("19/12/2026")
    expect(formatDate("2026-12-18T18:29:00.000Z")).toBe("18/12/2026") // 23:59 IST
    expect(formatDate("2026-12-18")).toBe("18/12/2026")
    expect(formatDate(null)).toBe("—")
    expect(formatDate("not-a-date")).toBe("—")
  })

  it("formatDateTime shows IST, not UTC or the viewer's zone", () => {
    expect(formatDateTime("2026-12-18T20:00:00.000Z")).toMatch(/19\/12\/2026, 1:30.*IST/i)
    expect(formatDateTime(null)).toBe("—")
  })

  it("today/hour fall back to IST for empty or unknown zones, never server UTC", () => {
    const at = new Date("2026-12-18T20:00:00Z") // 01:30 IST on 19 Dec, 20:00 UTC on 18 Dec
    expect(today("", at)).toBe("2026-12-19")
    expect(today("Not/AZone", at)).toBe("2026-12-19")
    expect(hourInTimeZone("", at)).toBe(1)
    expect(hourInTimeZone("Not/AZone", at)).toBe(1)
    expect(hourInTimeZone("Asia/Kolkata", new Date("2026-12-18T18:30:00Z"))).toBe(0) // midnight IST, not 24
  })
})
