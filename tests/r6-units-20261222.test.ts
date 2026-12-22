/** Fix round 6 of 2026-12-22 (R6-05, R6-06, R6-07, R6-10): the parts that need no database. */
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { createElement as h, type ComponentType } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }),
  usePathname: () => "/dashboard/weekly",
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock("@/app/(app)/dashboard/business-development/actions", () => ({ decideQuotationFormAction: vi.fn(), quotationStatusAction: vi.fn() }))

import { QuotationDecisionForm } from "@/app/(app)/dashboard/quotations/[id]/quotation-decision-form"
import { DayInput, MonthInput, typedProblem } from "@/components/form/day-input"
import { PeriodStepper } from "@/components/report-actions"
import { quotationClosings, QUOTATION_STATUSES, QUOTATION_TRANSITIONS } from "@/lib/business-development/rules"
import { showTypedMonth, typedMonth } from "@/lib/dates"
import { originText, stageEventText } from "@/lib/stage-history"
import { createToastClock, leftOnScreen, TOAST_LOADING_MAX_MS, toastLifetime } from "@/lib/toast-lifetime"

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []))
const markup = (c: unknown, props: Record<string, unknown>) => renderToStaticMarkup(h(c as ComponentType, props))

describe("R6-05 toasts always end", () => {
  it.each(["success", "error", "warning", "info", undefined])("a %s toast is gone within 6 s whatever duration it asked for", (type) => {
    for (const duration of [undefined, 1, 30_000, Infinity, NaN]) {
      const gone: (string | number)[] = []
      const clock = createToastClock((id) => gone.push(id))
      const list = [{ id: "a", type, duration, title: "Not saved" }]
      clock.sweep(list, 0)
      clock.sweep(list, 6_000)
      expect(gone).toEqual(["a"])
    }
  })

  it("an error next to a stream of other messages still ends on time", () => {
    const gone: (string | number)[] = []
    const clock = createToastClock((id) => gone.push(id))
    const error = { id: "error", type: "error", title: "Not saved" }
    for (let t = 0; t <= 6_000; t += 500) clock.sweep([error, { id: `n${t}`, title: "News" }], t)
    expect(gone).toContain("error")
  })

  it("one late check after a sleeping tab is enough", () => {
    const expire = vi.fn()
    const clock = createToastClock(expire)
    clock.sweep([{ id: 1, type: "error" }], 0)
    clock.sweep([{ id: 1, type: "error" }], 10 * 60_000)
    expect(expire).toHaveBeenCalledWith(1)
  })

  it("a loading toast stays while the work can still finish, then ends too", () => {
    const expire = vi.fn()
    const clock = createToastClock(expire)
    const list = [{ id: 1, type: "loading", duration: Infinity }]
    clock.sweep(list, 0)
    clock.sweep(list, 10_000)
    expect(expire).not.toHaveBeenCalled()
    clock.sweep(list, TOAST_LOADING_MAX_MS)
    expect(expire).toHaveBeenCalledTimes(1)
    expect(Number.isFinite(toastLifetime(list[0]))).toBe(true)
  })

  it("a dead message is redrawn away also when a live one is next to it", () => {
    expect(leftOnScreen(2, 1)).toBe(true)
    expect(leftOnScreen(1, 1)).toBe(false)
  })

  it("no screen asks for a toast that never ends", () => {
    for (const f of files("src")) expect(readFileSync(f, "utf8"), f).not.toMatch(/duration:\s*(Infinity|Number\.POSITIVE_INFINITY)|id:\s*["'`]persist:/)
  })
})

describe("R6-06 one date format in every date box", () => {
  it("no screen uses the browser's own date, month, week or time box, not even through a variable", () => {
    for (const f of files("src")) {
      const code = readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, "")
      expect(code, f).not.toMatch(/type=\{?\s*["'`](date|month|week|time|datetime-local)["'`]/)
      expect(code, f).not.toMatch(/<(input|Input)\b[^>]*\btype=\{\s*kind\b/)
      expect(code, f).not.toMatch(/\btype:\s*["'](month|week|datetime-local)["']/)
    }
  })

  it("the weekly and monthly period boxes read dd/mm/yyyy and mm/yyyy", () => {
    const week = markup(PeriodStepper, { param: "week", value: "2026-12-21", prev: "2026-12-14", next: null, kind: "date" })
    expect(week).toContain('value="21/12/2026"')
    expect(week).toContain('placeholder="dd/mm/yyyy"')
    const month = markup(PeriodStepper, { param: "month", value: "2026-12", prev: "2026-11", next: null, kind: "month" })
    expect(month).toContain('value="12/2026"')
    for (const m of [week, month]) expect(m).not.toMatch(/type="(date|month)"/)
  })

  it("the form still receives the ISO value under the same name", () => {
    const day = markup(DayInput, { name: "paidOn", defaultValue: "2026-12-01", required: true, "aria-label": "Paid on" })
    expect(day).toMatch(/<input type="hidden" name="paidOn" value="2026-12-01"/)
    expect(day).toContain('value="01/12/2026"')
    expect(day).toMatch(/aria-label="Paid on"/)
    expect(day).toMatch(/required=""/)
    expect(day).toMatch(/aria-haspopup="dialog"/)
    expect(markup(MonthInput, { name: "month", defaultValue: "2026-12" })).toMatch(/<input type="hidden" name="month" value="2026-12"/)
  })

  it("typed text is checked against the calendar and the limits", () => {
    expect(typedProblem("", "day")).toBe("")
    expect(typedProblem("01/12/2026", "day", "2026-11-30", "2026-12-22")).toBe("")
    expect(typedProblem("31/02/2026", "day")).toContain("15/12/2026")
    expect(typedProblem("23/12/2026", "day", undefined, "2026-12-22")).toBe("Choose a date up to 22/12/2026.")
    expect(typedProblem("01/01/2020", "day", "2026-01-01")).toBe("Choose a date from 01/01/2026.")
    expect(typedProblem("13/2026", "month")).toContain("12/2026")
    expect(typedMonth("12/2026")).toBe("2026-12")
    expect(showTypedMonth("2026-12")).toBe("12/2026")
  })
})

describe("R6-07 how a record was created", () => {
  it("says manual or import, never just Confirmed for a record staff entered", () => {
    expect(originText({ imported: false, at: "2026-12-22T05:00:00Z" })).toBe("Created manually")
    expect(originText({ imported: true, at: "2026-12-22T05:00:00Z" })).toBe("Created by an import")
    const event = { source: "confirmed", date: "2026-12-22", from: null }
    expect(stageEventText({ ...event, imported: false }, { entry: true }).badge).toBe("Created manually")
    expect(stageEventText({ ...event, imported: false }).badge).toBe("Entered by staff")
    expect(stageEventText({ ...event, imported: true }).badge).toBe("Confirmed history")
  })
})

describe("R6-10 closing a quotation", () => {
  it.each(["Draft", "Sent"])("a %s quotation can be rejected or expired, with a required reason", (status) => {
    expect(quotationClosings(status)).toEqual(["Rejected", "Expired"])
    const form = markup(QuotationDecisionForm, { id: "q", status })
    expect(form).toContain("Reject or expire")
    expect(form).toMatch(/<(input|textarea)[^>]*(name="reason"[^>]*required|required[^>]*name="reason")/)
  })
  it.each(["Accepted", "Rejected", "Expired"])("a %s quotation offers nothing", (status) => {
    expect(quotationClosings(status)).toEqual([])
    expect(markup(QuotationDecisionForm, { id: "q", status })).toBe("")
  })
  it("every status has its allowed moves", () => expect(Object.keys(QUOTATION_TRANSITIONS).sort()).toEqual([...QUOTATION_STATUSES].sort()))
})
