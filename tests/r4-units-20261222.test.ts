/** Final fix round of 2026-12-22: what can be checked without a database (R4-05, 08, 09, 10, 11, 12). */
import { createElement as h } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {}, prefetch: () => {} }),
  usePathname: () => "/dashboard/candidates",
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock("@/app/(app)/dashboard/ad-spend-actions", () => ({ saveAdSpend: vi.fn(), saveAdsReport: vi.fn(), readAdsReportFile: vi.fn(), deleteAdSpend: vi.fn() }))
vi.mock("@/app/(app)/dashboard/leads-actions", () => ({
  archiveLead: vi.fn(),
  getLeadDetail: vi.fn(),
  updateRecruitmentLead: vi.fn(),
}))
vi.mock("@/components/recruitment/candidate-jobs", () => ({ CandidateJobs: () => null }))
vi.mock("@/components/recruitment/employer-jobs", () => ({ EmployerJobs: () => null }))

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { AdSpendSection } from "@/app/(app)/dashboard/ad-spend-section"
import { CandidateList } from "@/app/(app)/dashboard/candidates/candidate-list"
import { positionsWarning } from "@/app/(app)/dashboard/vacancies/vacancy-form-values"
import { BdCursorPager, BdPager } from "@/components/business-development/shared"
import { KpiCard } from "@/components/dashboard/kpi-card"
import { DayInput } from "@/components/form/day-input"
import { withoutStaleErrors } from "@/components/form/form-kit"
import { applySpendChanges, pendingSpendChanges, submitSpend, type SpendEntry } from "@/lib/ads/spend-changes"
import { showTypedDay, typedDay } from "@/lib/dates"
import { pageLabel, showingLabel } from "@/lib/format"
import { MONEY_DECIMALS_MESSAGE, MONEY_DIGITS_MESSAGE, moneyTypingProblem, parseMoney } from "@/lib/money-input"
import { createToastClock, TOAST_GRACE_MS, TOAST_MS, toastLifetime } from "@/lib/toast-lifetime"

const text = (html: string) => html.replace(/<[^>]*>/g, "")

describe("R4-05 amounts", () => {
  it.each([
    ["0.01", 0.01],
    ["1.50", 1.5],
    ["1,000.50", 1000.5],
    ["250", 250],
  ])("%s is taken as typed", (typed, amount) => expect(parseMoney(typed)).toEqual({ ok: true, amount }))
  it.each(["1.005", "1.999"])("%s is refused for its decimals, not cut or rounded", (typed) =>
    expect(parseMoney(typed)).toEqual({ ok: false, error: MONEY_DECIMALS_MESSAGE }),
  )
  it("says something else for letters, and never 'unsupported characters'", () => {
    expect(MONEY_DECIMALS_MESSAGE).toBe("Enter an amount with up to 2 decimal places.")
    expect(parseMoney("abc")).toEqual({ ok: false, error: MONEY_DIGITS_MESSAGE })
    expect(parseMoney("")).toEqual({ ok: false, error: "Enter an amount." })
    for (const t of ["1.005", "abc", "1.2.3"]) expect(moneyTypingProblem(t)).not.toMatch(/unsupported/)
  })
})

describe("R4-05 / R4-10 ad spend", () => {
  const december: SpendEntry = { id: "a", periodStart: "2026-12-01", amount: 3100, notes: null }
  const range = { from: "2026-12-01", to: "2026-12-31" }
  const figures = (rows: SpendEntry[]) =>
    text(
      renderToStaticMarkup(
        h(AdSpendSection, {
          platform: "meta",
          label: "Meta Ads",
          currency: "INR",
          range,
          rows,
          leads: 10,
          placements: 1,
          income: 6200,
          canEdit: false,
        }),
      ),
    )

  it("a saved or deleted month changes the figures before the page is read again", () => {
    expect(figures([december])).toMatch(/You spent₹3,100.*₹310.* each.*2\.00×/)
    const saved = new Map([["2026-12", { amount: 6200, notes: null }]])
    expect(figures(applySpendChanges([december], pendingSpendChanges(saved, [december])))).toMatch(/You spent₹6,200.*₹620.* each.*1\.00×/)
    expect(figures(applySpendChanges([december], new Map([["2026-12", null]])))).toMatch(/You spent—Not entered/)
    expect(applySpendChanges([], saved)).toEqual([{ id: "", periodStart: "2026-12-01", amount: 6200, notes: null }])
  })
  it("stops overriding once the server shows the change", () => {
    const saved = new Map([["2026-12", { amount: 6200, notes: null }]])
    expect(pendingSpendChanges(saved, [{ ...december, amount: 6200 }]).size).toBe(0)
    expect(pendingSpendChanges(new Map([["2026-12", null]]), []).size).toBe(0)
  })

  const ui = (result: { ok: true } | { ok: false; error: string } | Error) => {
    const calls: string[] = []
    return {
      calls,
      save: vi.fn(async () => {
        if (result instanceof Error) throw result
        return result
      }),
      invalid: (m: string) => void calls.push(`invalid ${m}`),
      failed: (m: string) => void calls.push(`failed ${m}`),
      saved: (month: string, e: { amount: number }) => void calls.push(`saved ${month} ${e.amount}`),
      close: () => void calls.push("close"),
    }
  }
  it("a successful save updates the figures and closes the popup", async () => {
    const u = ui({ ok: true })
    expect(await submitSpend({ month: "2026-12", amount: "1,000.50", notes: " x " }, u)).toBe(true)
    expect(u.save).toHaveBeenCalledWith({ periodStart: "2026-12-01", amount: 1000.5, notes: "x" })
    expect(u.calls).toEqual(["saved 2026-12 1000.5", "close"])
  })
  it("a refused or failed save keeps it open and says why", async () => {
    const refused = ui({ ok: false, error: "No" })
    expect(await submitSpend({ month: "2026-12", amount: "5", notes: "" }, refused)).toBe(false)
    expect(refused.calls).toEqual(["failed No"])
    const offline = ui(new TypeError("fetch failed"))
    await submitSpend({ month: "2026-12", amount: "5", notes: "" }, offline)
    expect(offline.calls).toEqual([expect.stringMatching(/^failed .*not saved/)])
    const invalid = ui({ ok: true })
    await submitSpend({ month: "2026-12", amount: "1.005", notes: "" }, invalid)
    expect(invalid.save).not.toHaveBeenCalled()
    expect(invalid.calls).toEqual([`invalid ${MONEY_DECIMALS_MESSAGE}`])
  })
})

describe("R4-08 toasts and warnings do not outlive their cause", () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())
  it("every finished toast expires on its own clock, once", () => {
    const expired: (string | number)[] = []
    const clock = createToastClock((id) => expired.push(id))
    const saved = { id: 1, title: "Saved" }
    const working = { id: 2, type: "loading" }
    const later = { id: 4, title: "Later" }
    clock.sweep([saved, working], 0)
    // Another toast arriving does not give the first one more time.
    clock.sweep([saved, working, later], TOAST_MS)
    clock.sweep([saved, working, later], TOAST_MS + TOAST_GRACE_MS)
    expect(expired).toEqual([1])
    clock.sweep([working, later], 2 * TOAST_MS + TOAST_GRACE_MS)
    expect(expired).toEqual([1, 4])
    // The loading toast turned into its result: now it has a short lifetime too.
    const done = { id: 2, type: "success", title: "Done" }
    clock.sweep([done], 20_000)
    clock.sweep([done], 20_000 + toastLifetime(done))
    expect(expired).toEqual([1, 4, 2])
  })
  it("a toast closed by the user, or a page being left, stops the clock", () => {
    const expire = vi.fn()
    const clock = createToastClock(expire)
    clock.sweep([{ id: 1 }, { id: 2 }], 0)
    clock.sweep([{ id: 2 }], 1_000)
    clock.sweep([], 2_000)
    clock.sweep([], 60_000)
    expect(expire).not.toHaveBeenCalled()
  })
  it("the positions note follows the number in the box", () => {
    expect(positionsWarning(5000)).toMatch(/very large/)
    expect(positionsWarning(5)).toBeNull()
  })
  it("correcting a field drops the server's message about it, and a duplicate warning about other contact details", () => {
    const errors = { phone: "Bad", location: "Too long", confirmDuplicate: "Possible duplicate", duplicateHref: "/x" }
    expect(withoutStaleErrors(errors, "phone")).toEqual({ location: "Too long" })
    expect(withoutStaleErrors(errors, "location")).toEqual({ phone: "Bad", confirmDuplicate: "Possible duplicate", duplicateHref: "/x" })
    expect(withoutStaleErrors(errors, "notes")).toBe(errors)
  })
})

describe("R4-09 candidate name", () => {
  it.each(["QA-HARK Candidate 1 (Edited)", `Very Long ${"Name ".repeat(30)}End`])("the list shows %s once", (name) => {
    const row = {
      id: "00000000-0000-4000-8000-000000000001",
      name,
      externalId: null,
      phone: null,
      location: null,
      assignedTo: null,
      jobRole: null,
      enquiryDate: "2026-12-22",
      stageId: 1,
      stage: "New Enquiry",
      stageCategory: "open",
      nextFollowUp: null,
      version: "2026-12-22T00:00:00.000Z",
    }
    const html = renderToStaticMarkup(
      h(
        QueryClientProvider,
        { client: new QueryClient() },
        h(CandidateList, {
          rows: [row],
          archived: [],
          archivedMore: false,
          total: 1,
          query: { search: "", view: "all", stageId: null, owner: "", sort: "newest" },
          counts: { all: 1, due: 0, active: 1, joined: 0, closed: 0 },
          stages: [{ id: 1, key: "new_enquiry", label: "New Enquiry", category: "open", rank: 1, isActive: true, count: 1 }],
          owners: [],
          period: null,
          params: {},
          links: { page: "/x", clear: "/x", anyDate: "/x", add: "/x", import: "/x" },
          today: "2026-12-22",
          overdueIncludesOnHold: false,
          suggestions: { jobRoles: [], owners: [] },
          cvAutofill: { enabled: true },
          canEdit: false,
          canArchive: false,
          menu: null,
          pager: null,
        }),
      ),
    )
    const table = text(/<ul aria-label="Candidate list"[\s\S]*<\/ul>/.exec(html)![0])
    expect(table.split(name.trim())).toHaveLength(2)
  })
})

describe("R4-11 spacing and dates", () => {
  it("keeps the spaces in pager texts", () => {
    expect(showingLabel(6, 6, "batches")).toBe("Showing 6 of 6 batches")
    expect(showingLabel("51–100", 1630)).toBe("Showing 51–100 of 1,630")
    expect(pageLabel(1, 2)).toBe("Page 1 of 2")
    expect(pageLabel(5, 0)).toBe("Page 1 of 1")
    const pager = text(renderToStaticMarkup(h(BdPager, { total: 60, page: 1, pageSize: 50, params: {}, path: "/x" })))
    expect(pager).toContain("Showing 1–50 of 60")
    expect(pager).toContain("Page 1 of 2")
    const cursor = h(BdCursorPager, { total: 6, shown: 6, start: 0, prevCursor: null, nextCursor: null, params: {}, path: "/x" })
    expect(text(renderToStaticMarkup(cursor))).toContain("Showing 1–6 of 6")
  })
  it("reads and writes dates as dd/mm/yyyy whatever the browser's language", () => {
    expect(showTypedDay("2026-12-05")).toBe("05/12/2026")
    expect(showTypedDay("")).toBe("")
    for (const typed of ["05/12/2026", "5-12-2026", "05122026", "2026-12-05"]) expect(typedDay(typed)).toBe("2026-12-05")
    for (const typed of ["12/25/2026", "31/02/2026", "05/12", ""]) expect(typedDay(typed)).toBeNull()
    const html = renderToStaticMarkup(h(DayInput, { name: "d", defaultValue: "2026-12-05" }))
    expect(html).toMatch(/type="text"[^>]*value="05\/12\/2026"/)
    expect(html).toMatch(/type="hidden"[^>]*name="d"[^>]*value="2026-12-05"/)
    expect(html).not.toContain('type="date"')
  })
})

describe("R4-12 narrow cards", () => {
  it("KPI labels wrap instead of being cut", () => {
    const html = renderToStaticMarkup(
      h(KpiCard, { label: "Candidate enquiries received", value: "4", footer: [{ label: "Lost or not proceeding", value: "1" }] }),
    )
    expect(html).not.toMatch(/truncate/)
    expect(html).toMatch(/<h3[^>]*wrap-break-word/)
  })
})
