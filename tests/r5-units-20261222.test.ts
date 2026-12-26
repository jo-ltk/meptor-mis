/** Fix round 5 of 2026-12-22, pure logic and static rendering. */
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { createElement as h, type ComponentType } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {} }),
  usePathname: () => "/dashboard/quotations/q1",
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock("@/app/(app)/dashboard/business-development/actions", () =>
  Object.fromEntries(
    [
      "allocatePaymentAction", "reversePaymentAction", "decideQuotationFormAction", "markQuotationSentAction",
      "quotationStatusAction", "archiveBdAction", "archiveStatusAction", "restoreBdAction", "deleteArchivedBdAction",
    ].map((name) => [name, async () => ({})]),
  ),
)
vi.mock("@/app/(app)/dashboard/business-development/flow-actions", () => ({}))
vi.mock("@/app/(app)/dashboard/leads-actions", () => ({ deleteArchivedLead: vi.fn(), restoreLead: vi.fn() }))

import { ArchivedShell } from "@/app/(app)/dashboard/admin/archived/archived-shell"
import { PaymentActions } from "@/app/(app)/dashboard/payments/payment-actions"
import { QuotationNextStep, QuotationStatus } from "@/app/(app)/dashboard/quotations/quotation-status"
import { MONEY_TYPING, TextField, ValidatedForm } from "@/components/form/form-kit"
import { applySpendChanges, deleteSpend, type SpendEntry } from "@/lib/ads/spend-changes"
import { datesInQuestion } from "@/lib/assistant/date-range"
import { moneyNumber, withMoneyCheck } from "@/lib/money-input"
import { recordSearchMessage, recordSearchState } from "@/lib/palette-state"
import { quotationWasSent } from "@/lib/quotation-sent"
import { stageEventText } from "@/lib/stage-history"
import { createToastClock, leftOnScreen, TOAST_MAX_MS, toastLifetime } from "@/lib/toast-lifetime"
import { attemptArchive } from "@/lib/archive-attempt"
import { sameLocation } from "@/lib/recruitment/model"
import { createLoadingClock, LOADING_TIMEOUT_MS } from "@/components/loading-timeout"

afterEach(() => vi.useRealTimers())
const never = () => new Promise<never>(() => {})

describe("R5-03 nothing waits for ever", () => {
  it("an archive that never answers, with a check that never answers, ends in a retryable error within 10 s", async () => {
    vi.useFakeTimers()
    let outcome: unknown
    void attemptArchive(never, never).then((o) => (outcome = o))
    await vi.advanceTimersByTimeAsync(9_900)
    expect(outcome).toMatchObject({ ok: false, error: expect.stringContaining("Try again") })
  })

  it("an archive that went through although the answer was lost is a success", async () => {
    vi.useFakeTimers()
    const outcome = attemptArchive(never, async () => true)
    await vi.advanceTimersByTimeAsync(7_600)
    expect(await outcome).toEqual({ ok: true })
  })

  it("a refusal keeps the server's reason, and a late answer still counts", async () => {
    expect(await attemptArchive(async () => ({ error: "Reverse the payment first." }), async () => false)).toEqual({
      ok: false,
      error: "Reverse the payment first.",
    })
    vi.useFakeTimers()
    const late = vi.fn()
    const archive = () => new Promise<{ redirectTo: string }>((r) => setTimeout(() => r({ redirectTo: "/x" }), 12_000))
    const outcome = attemptArchive(archive, never, late)
    await vi.advanceTimersByTimeAsync(9_900)
    expect((await outcome).ok).toBe(false)
    await vi.advanceTimersByTimeAsync(3_000)
    expect(late).toHaveBeenCalledWith("/x")
  })

  it("skeletons that follow each other share one clock, so the reload notice comes within 10 s of waiting", () => {
    expect(LOADING_TIMEOUT_MS).toBeLessThan(10_000)
    const clock = createLoadingClock()
    let t = 1_000_000
    const watch = (loading: boolean, ms: number) => {
      let stuck = false
      for (const end = t + ms; t < end; t += 500) stuck = clock(loading, t)
      return stuck
    }
    expect(watch(true, 3_000)).toBe(false)
    expect(watch(false, 500)).toBe(false) // the next skeleton takes over
    expect(watch(true, 5_500)).toBe(true)
    // Loaded, then a new wait a while later: the clock starts again.
    expect(watch(false, 5_000)).toBe(false)
    expect(watch(true, 7_500)).toBe(false)
  })
})


describe("R5-10 same location", () => {
  it.each([
    ["Test City", "Alappuzha"], ["Test City", "Alappuzha City"], ["Kochi, Kerala", "Alappuzha, Kerala"], ["", ""], [null, "Kochi"],
    ["Unknown", "Unknown"], ["N/A", "N/A"], ["-", "-"], ["Not specified", "not specified"], ["Kerala", "Kochi, Kerala"],
  ])("%s and %s are not the same", (a, b) => expect(sameLocation(a, b)).toBe(false))
  it.each([
    ["Kochi", " kochi "], ["Kochi City", "Kochi"], ["Kakkanad, Kochi", "Kochi, Kerala 682030"], ["Kochi (Kerala)", "Kochi - India"], ["Kerala", "kerala"],
  ])("%s and %s are the same", (a, b) => expect(sameLocation(a, b)).toBe(true))
})

const markup = (c: unknown, props: Record<string, unknown>, ...children: never[]) => renderToStaticMarkup(h(c as ComponentType, props, ...children))

describe("R5-04 a quotation marked as sent", () => {
  it("shows Sent and 'Client said yes' at once in the header and the next step, for that quotation only", () => {
    const decision = (id: string) => markup(QuotationNextStep, { id, number: "Q-1", status: "Draft", can: { manage: true, finance: true, write: true } })
    expect(decision("q1")).toContain("Mark as sent")
    expect(decision("q1")).not.toContain("Client said yes")
    quotationWasSent("q1")
    expect(markup(QuotationStatus, { quotationId: "q1", status: "Draft" })).toBe("Sent")
    expect(decision("q1")).toContain("Client said yes")
    expect(decision("q1")).not.toContain("Mark as sent")
    expect(decision("q2")).toContain("Mark as sent")
    // What the server says later always wins.
    expect(markup(QuotationStatus, { quotationId: "q1", status: "Accepted" })).toBe("Accepted")
  })
})

describe("R5-07 an amount with 3 decimals", () => {
  it.each(["1.005", "1.999"])("%s stays in the box and is a problem of the form, not a rounded value", (typed) => {
    const field = h(TextField, { name: "amount", label: "Amount", allow: MONEY_TYPING, defaultValue: typed, validate: () => null })
    const html = renderToStaticMarkup(h(ValidatedForm as ComponentType<Record<string, unknown>>, { action: async () => ({}) }, field))
    expect(html).toContain(`value="${typed}"`)
  })
  it("the box no longer refuses the keystroke, and the check that blocks saving sees the text as typed", () => {
    const check = withMoneyCheck((v) => (moneyNumber(v) > 0 ? null : "Enter an amount above 0."))
    for (const typed of ["1.005", "1.999", "abc", "-1"]) expect(check(typed, {}), typed).toEqual(expect.any(String))
    for (const typed of ["1.00", "1.99", "1,000.5"]) expect(check(typed, {}), typed).toBeNull()
    const kit = readFileSync("src/components/form/form-kit.tsx", "utf8")
    expect(kit).toContain("if (allow && !money && !allow.test(v))")
    expect(kit).toContain("validate: check, extra: rejected")
  })
})

describe("R5-11 toasts", () => {
  it("no finished toast lives longer than 6 s, whatever it asked for", () => {
    expect(TOAST_MAX_MS).toBeLessThanOrEqual(6_000)
    for (const duration of [undefined, 2_500, 4_000, 7_000, 60_000]) expect(toastLifetime({ id: 1, duration })).toBeLessThanOrEqual(6_000)
  })
  it("'Quotation accepted' from the bell is closed by 6 s and is an ordinary toast that a page change clears", () => {
    const bell = readFileSync("src/components/notifications/notification-bell.tsx", "utf8")
    expect(bell).not.toMatch(/persist|PERSISTENT/)
    const closed: unknown[] = []
    const clock = createToastClock((id) => closed.push(id))
    const news = [{ id: "notification:quotation-accepted", title: "Quotation accepted", duration: 4_000 }]
    clock.sweep(news, 0)
    clock.sweep(news, 6_000)
    expect(closed).toEqual(["notification:quotation-accepted"])
  })
  it("a message the toaster could not remove is redrawn away, also while another one is alive", () => {
    expect(leftOnScreen(1, 0)).toBe(true)
    expect(leftOnScreen(2, 1)).toBe(true)
    expect(leftOnScreen(1, 1)).toBe(false)
    expect(leftOnScreen(0, 0)).toBe(false)
  })
})

describe("R5-12 archived records", () => {
  const row = (i: number) => ({
    id: `id-${i}`, leadType: "candidate", name: `QA ${"long name ".repeat(12)}${i}`, externalId: null, enquiryDate: "2026-12-01", stage: "New Enquiry",
    archivedAt: "2026-12-22T10:00:00.000Z", archiveReason: "reason ".repeat(20), archivedBy: "Admin",
  })
  const page = (count: number, nextCursor: string | null) =>
    markup(ArchivedShell, {
      variant: "recruitment", data: Array.from({ length: count }, (_, i) => row(i)), tabs: null, intro: null,
      pager: { total: nextCursor ? 60 : count, prevCursor: null, nextCursor, params: {} },
    })
  const labels = (html: string) => html.replace(/<[^>]+>/g, " ").match(/Showing \d+(?:–\d+)? of \d+(?: records)?/g) ?? []
  it("37 records have one label, and every row's Delete is in the pinned column", () => {
    const html = page(37, null)
    expect(labels(html).map((l) => l.trim())).toEqual(["Showing 1–20 of 37 records"])
    expect(html).toContain("Page 1 of 2")
    expect(html.match(/<td[^>]*sticky right-0[^>]*>(?:(?!<\/td>).)*Permanently delete/g)).toHaveLength(20)
  })
  it("with more pages on the server only the server's pager counts, and this page is shown whole", () => {
    const html = page(50, "next")
    expect(labels(html).map((l) => l.trim())).toEqual(["Showing 1–50 of 60 records"])
    expect(html.match(/Permanently delete/g)).toHaveLength(50)
  })
})

describe("R5-13 one date format", () => {
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) => {
      const p = join(dir, n)
      return statSync(p).isDirectory() ? files(p) : p.endsWith(".tsx") ? [p] : []
    })
  it("no page prints a stored date, a UTC time or a browser-language date box", () => {
    const wrong: string[] = []
    for (const f of [...files("src/app/(app)"), ...files("src/components")]) {
      readFileSync(f, "utf8").split("\n").forEach((line, i) => {
        const text = line.replace(/\/\/.*$|\{\/\*.*\*\/\}/g, "")
        const raw = /(?:>|·|\s|^)\$?\{(?:\w+\.)*\w*(?:invoice|due|payment|enquiry|scheduled|actual|quote|start|End)Date(?: \?\? "—")?\}/.test(text) && !/=\{/.test(text)
        if (raw || /type="date"|\} UTC|toLocaleDateString\(\)|"en-US"/.test(text)) wrong.push(`${f}:${i + 1} ${text.trim()}`)
      })
    }
    expect(wrong).toEqual([])
  })
})

describe("R5-14 payment corrections", () => {
  it("a row has no reverse or archive controls until Correct is pressed", () => {
    const html = markup(PaymentActions, { paymentId: "p1", name: "Acme", reversed: false, invoices: [], amount: "", archive: h("button", null, "Archive this payment") })
    expect(html).toContain("Correct")
    expect(html).not.toMatch(/Archive this payment|What went wrong|Put on invoice|<form/)
  })
})

describe("R5-15 search popup", () => {
  it("nonsense: first only 'Searching', then only 'No results'", () => {
    const say = (answered: boolean, records = 0, failed = false) =>
      recordSearchMessage(recordSearchState({ searchable: true, answered, records, failed }), "zzqqx")
    expect(say(false)).toBe("Searching records…")
    expect(say(true)).toMatch(/^No results/)
    expect(say(true, 3)).toBeNull()
    expect(say(true, 0, true)).toMatch(/could not be searched/)
    // The list's own "No results." is only there when no record search is speaking.
    expect(readFileSync("src/components/search-palette.tsx", "utf8")).toMatch(/searchState === "off" && \(\s*<CommandEmpty/)
  })
})

describe("R5-16 stage history wording", () => {
  it("says created manually or first import, by where the record came from", () => {
    const e = { source: "baseline", date: "2026-12-22", from: null }
    expect(stageEventText({ ...e, imported: false })).toEqual({ when: "Already at this stage on 22/12/2026 (record created manually)", badge: "Created manually" })
    expect(stageEventText({ ...e, imported: true }).when).toContain("(first import)")
  })
})

describe("R5-18 deleting ad spend", () => {
  const rows = [
    { id: "a", periodStart: "2026-12-01", amount: 500, notes: null },
    { id: "b", periodStart: "2026-11-01", amount: 300, notes: null },
  ]
  it("removes the row and closes the popup at once, also when other months are left", async () => {
    let shown: SpendEntry[] = rows
    const close = vi.fn()
    const deleted = (month: string) => (shown = applySpendChanges(rows, new Map([[month, null]])))
    expect(await deleteSpend(rows[0], { remove: async () => ({ ok: true }), failed: vi.fn(), deleted, close })).toBe(true)
    expect(shown.map((r) => r.id)).toEqual(["b"])
    expect(close).toHaveBeenCalledOnce()
  })
  it("a refusal or a lost connection keeps it open and says why", async () => {
    for (const remove of [async () => ({ ok: false as const, error: "No." }), () => Promise.reject(new Error("net"))]) {
      const ui = { remove, failed: vi.fn(), deleted: vi.fn(), close: vi.fn() }
      expect(await deleteSpend(rows[0], ui)).toBe(false)
      expect(ui.failed).toHaveBeenCalledOnce()
      expect(ui.close).not.toHaveBeenCalled()
    }
  })
})

describe("R5-02 dates in a question", () => {
  it.each([
    ["Quotes sent 21–27 Dec", "2026-12-21", "2026-12-27"], ["21-27 December 2026", "2026-12-21", "2026-12-27"], ["21st to 27th Dec", "2026-12-21", "2026-12-27"],
    ["from 28 Dec to 3 Jan", "2026-12-28", "2027-01-03"], ["Dec 21-27", "2026-12-21", "2026-12-27"], ["on 22 Dec?", "2026-12-22", "2026-12-22"],
    ["21/12/2026 - 27/12/2026", "2026-12-21", "2026-12-27"], ["2026-12-21 to 2026-12-27", "2026-12-21", "2026-12-27"], ["5 March", "2026-03-05", "2026-03-05"],
  ])("%s", (q, from, to) => expect(datesInQuestion(q, "2026-12-22")).toMatchObject({ from, to }))
  it("is not fooled by other numbers", () => {
    for (const q of ["How many candidates?", "31 Feb", "Find QT-2026-12", "top 5 maybe"]) expect(datesInQuestion(q, "2026-12-22"), q).toBeNull()
  })
})
