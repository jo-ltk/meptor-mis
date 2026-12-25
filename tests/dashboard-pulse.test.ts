/** The first screen of the Dashboard, Weekly MIS and Monthly MIS: goal against money received, and what to do next. */
import { describe, expect, it } from "vitest"
import { dataAge } from "@/components/data-freshness"
import { goalOf, nextActions } from "@/lib/dashboard/pulse"
import { navPathFor, overviewTabs, pagesForRole } from "@/lib/nav"

const DECEMBER = { from: "2026-12-01", to: "2026-12-31" }
const row = (collected: number, target: number, currency = "INR") => ({ currency, collected, target, achievement: null, outstanding: 0 })
const goal = (collected: number, target: number, today: string, toDate = false) =>
  goalOf([row(collected, target)], "INR", DECEMBER, today, toDate)

describe("money goal", () => {
  it("is on track, a little behind or behind, measured against the days that are over", () => {
    // 16 December: 15 of 31 days are over, so 48,387 of 1,00,000 is expected.
    expect(goal(50_000, 100_000, "2026-12-16")).toMatchObject({ state: "on-track", left: 50_000, daysLeft: 16, percent: 50 })
    expect(goal(40_000, 100_000, "2026-12-16").state).toBe("close")
    expect(goal(30_000, 100_000, "2026-12-16").state).toBe("behind")
  })

  it("does not call the first morning of a month late", () => {
    expect(goal(0, 100_000, "2026-12-01")).toMatchObject({ state: "on-track", pace: 0, daysLeft: 31 })
  })

  it("has a last day, and a finished period is never on track", () => {
    expect(goal(90_000, 100_000, "2026-12-31").daysLeft).toBe(1)
    expect(goal(99_999.5, 100_000, "2027-01-01")).toMatchObject({ state: "close", daysLeft: 0, left: 0.5, pace: 1 })
    expect(goal(100_000, 100_000, "2027-01-01")).toMatchObject({ state: "done", left: 0 })
  })

  it("does not promise days left when the range only runs up to today", () => {
    expect(goalOf([row(50, 100)], "INR", { from: "2026-04-01", to: "2026-12-25" }, "2026-12-25", true)).toMatchObject({
      daysLeft: 0,
      pace: 1,
      state: "behind",
    })
  })

  it("never adds currencies: the base currency with a goal, else any currency with one", () => {
    expect(goalOf([row(5, 0), row(7, 10, "AED")], "INR", DECEMBER, "2026-12-16")).toMatchObject({ currency: "AED", got: 7, goal: 10 })
    expect(goalOf([row(5, 9), row(7, 10, "AED")], "INR", DECEMBER, "2026-12-16")).toMatchObject({ currency: "INR", got: 5, goal: 9 })
    expect(goalOf([row(5, 0)], "INR", DECEMBER, "2026-12-16")).toMatchObject({ state: "none", got: 5, percent: null })
    expect(goalOf([], "INR", DECEMBER, "2026-12-16")).toMatchObject({ state: "none", currency: "INR", got: 0 })
  })
})

describe("what to do next", () => {
  const none = { overdue: 0, dueToday: 0, callsHref: (s: string) => `/calls?show=${s}`, lateInvoices: 0, unpaid: null, oldData: null }

  it("is empty when nothing waits", () => {
    expect(nextActions(none)).toEqual([])
  })

  it("names open enquiries and unpaid invoices, so nothing looks finished while they wait", () => {
    const list = nextActions({ ...none, openEnquiries: 1, unpaidInvoices: 2 })
    expect(list.map((x) => x.title)).toEqual(["Answer 1 enquiry", "Watch 2 unpaid invoices"])
    expect(list.some((x) => x.late)).toBe(false)
  })

  it("puts late calls first, then today's, then money, then the data", () => {
    const list = nextActions({ ...none, overdue: 5, dueToday: 1, lateInvoices: 2, unpaid: "₹10", oldData: "01/12/2026", unmapped: 34.2 })
    expect(list.map((x) => x.id)).toEqual(["overdue", "today", "invoices", "unpaid", "data", "sources"])
    expect(list[0]).toMatchObject({ title: "Call 5 people back", href: "/calls?show=overdue", late: true })
    expect(list[1].title).toBe("Call 1 person today")
  })
})

describe("one dashboard, three tabs", () => {
  it("marks the open tab, and the sidebar highlights Dashboard for all three", () => {
    expect(
      overviewTabs("/dashboard/weekly")
        .filter((t) => t.active)
        .map((t) => t.href),
    ).toEqual(["/dashboard/weekly"])
    for (const t of overviewTabs("/dashboard")) expect(navPathFor(t.href)).toBe("/dashboard")
  })

  it("search and the Go to menu still offer both reports", () => {
    const hrefs = pagesForRole("viewer").flatMap((g) => g.items.map((i) => i.href))
    expect(hrefs).toEqual(expect.arrayContaining(["/dashboard/weekly", "/dashboard/monthly"]))
  })
})

it("data is old after 8 days without an import or any dated activity", () => {
  const imports = [{ dataType: "candidates", reportingDate: "2026-12-10", committedAt: "2026-12-10" }]
  expect(dataAge(imports, "2026-12-18")).toMatchObject({ latest: "2026-12-10", stale: false })
  expect(dataAge(imports, "2026-12-19").stale).toBe(true)
  expect(dataAge(imports, "2026-12-19", "2026-12-19").stale).toBe(false)
  expect(dataAge([], "2026-12-19")).toMatchObject({ latest: null, stale: false })
})
