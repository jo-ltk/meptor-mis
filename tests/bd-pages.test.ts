/** Business Development and income screens: one list, one deal track, one next step. Static rendering. */
import { readFileSync } from "node:fs"
import { createElement as h, type ComponentType } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }),
  usePathname: () => "/dashboard/business-development",
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock("@/app/(app)/dashboard/business-development/actions", () => ({}))
vi.mock("@/app/(app)/dashboard/business-development/flow-actions", () => ({}))
vi.mock("@/components/business-development/pay-when-owed", () => ({ PayWhenOwed: () => "asks if an invoice is unpaid" }))

import { DealBoard } from "@/components/business-development/board"
import { BdList, statusTabs } from "@/components/business-development/bd-list"
import { DealTrack } from "@/components/business-development/deal-track"
import { BdPage } from "@/components/business-development/bd-page"
import type { Board, BoardCard, BoardColumn, Track } from "@/lib/business-development/flow"
import { BOARD_COLUMNS, cardStep, dealStep, dropStep, nextFreeNumber, trackStops } from "@/lib/business-development/next-step"

const ALL = { manage: true, finance: true, write: true }
const NONE = { manage: false, finance: false, write: false }
const markup = (c: unknown, props: Record<string, unknown>) => renderToStaticMarkup(h(c as ComponentType, props))
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")

const track = (over: Partial<Track> = {}): Track => ({
  enquiryId: "e1",
  enquiryStatus: "New",
  companyId: "c1",
  company: "Acme",
  quotes: [],
  work: [],
  invoices: [],
  ...over,
})
const quote = (status: string, id = "q1") => ({ id, number: "Q-1", status })
const work = (status: string, remainingMinor = 5000) => ({ id: "w1", number: "WO-1", status, remainingMinor })
const invoice = (outstandingMinor: number) => ({ id: "i1", workId: "w1", number: "INV-1", outstandingMinor })

describe("the next step of a deal", () => {
  const deals: [string, Track, string | null][] = [
    ["new enquiry", track(), "quote"],
    ["quotation not sent yet", track({ enquiryStatus: "Quoted", quotes: [quote("Draft")] }), "send"],
    ["quotation sent", track({ enquiryStatus: "Quoted", quotes: [quote("Sent")] }), "accept"],
    ["client said no", track({ enquiryStatus: "Quoted", quotes: [quote("Rejected")] }), "quote"],
    ["said yes", track({ enquiryStatus: "Work Confirmed", quotes: [quote("Accepted")], work: [work("Not Started")] }), "start"],
    ["working", track({ enquiryStatus: "Work Confirmed", quotes: [quote("Accepted")], work: [work("In Progress")] }), "finish"],
    ["finished", track({ enquiryStatus: "Work Confirmed", quotes: [quote("Accepted")], work: [work("Completed")] }), "invoice"],
    ["invoiced", track({ enquiryStatus: "Work Confirmed", quotes: [quote("Accepted")], work: [work("Completed", 0)], invoices: [invoice(5000)] }), "pay"],
    ["paid", track({ enquiryStatus: "Work Confirmed", quotes: [quote("Accepted")], work: [work("Completed", 0)], invoices: [invoice(0)] }), null],
    ["closed", track({ enquiryStatus: "Not Interested" }), null],
  ]
  it.each(deals)("%s", (_, t, kind) => {
    expect(dealStep(t, ALL)?.kind ?? null).toBe(kind)
    expect(dealStep(t, NONE)).toBeNull()
  })

  it("the track has one 'now' at most, and nothing after it is finished", () => {
    for (const [name, t] of deals) {
      const states = trackStops(t).map((s) => s.state)
      expect(states.filter((s) => s === "now" || s === "stopped").length, name).toBeLessThanOrEqual(1)
      expect(states.join(), name).toMatch(/^(done,?)*((now|stopped),?)?(later,?)*$/)
    }
    expect(trackStops(deals[8][1]).every((s) => s.state === "done")).toBe(true)
  })
})

describe("the track on a record page", () => {
  it("marks where you are, links the rest and offers one button", () => {
    const html = markup(DealTrack, { track: track({ enquiryStatus: "Quoted", quotes: [quote("Sent")] }), here: "quotation", can: ALL })
    expect(html.match(/aria-current="page"/g)).toHaveLength(1)
    expect(html).toContain('href="/dashboard/enquiries/e1"')
    expect(html.match(/<button/g)).toHaveLength(1)
    expect(text(html)).toContain("Client said yes")
  })
  it("says why there is no button when the role may not do the step", () => {
    const html = markup(DealTrack, { track: track(), here: "enquiry", can: NONE })
    expect(html).not.toContain("<button")
    expect(text(html)).toContain("Next: make quotation. Your role cannot do this")
  })
  it("offers nothing on an archived record", () => {
    const html = markup(DealTrack, { track: track(), here: "enquiry", can: ALL, step: null })
    expect(html).not.toMatch(/<button|Next/)
  })
})

const card = (over: Partial<BoardCard> = {}): BoardCard => ({
  id: "x1", company: "Acme", companyId: "c1", title: "N-1", status: "Draft", day: null, currency: "INR", amountMinor: 5000, ...over,
})
const column = (...cards: BoardCard[]): BoardColumn => ({
  total: cards.length,
  money: cards.length ? [{ currency: "INR", amountMinor: 5000 }] : [],
  cards,
})

describe("the board", () => {
  const board: Board = {
    quote: column(card({ id: "e1", title: "Payroll for 20 people", status: "New", currency: null, amountMinor: null })),
    decide: column(card({ id: "q1", status: "Sent", day: "2026-12-01" })),
    work: { ...column(card({ id: "w1", status: "In Progress" })), total: 9 },
    collect: column(card({ id: "i1", status: "Unpaid" })),
  }
  const show = (can = ALL) => markup(DealBoard, { board, can, today: "2026-12-25", columns: [...BOARD_COLUMNS] })

  it("every card can be moved on without dragging, by a named button", () => {
    const html = show()
    for (const label of ["Make quotation: Acme", "Client said yes: N-1", "Work is done: N-1", "Record payment: N-1"]) expect(html).toContain(`aria-label="${label}"`)
    expect(html).toContain("See all 9")
    expect(text(html)).toContain("Valid until 01/12/2026")
  })
  it("a viewer sees the same cards and no buttons", () => {
    const html = show(NONE)
    expect(html).toContain('href="/dashboard/work/w1"')
    expect(html).not.toContain("<button")
  })
  it("dropping a card does the step that really puts it in the next column", () => {
    expect(dropStep("quote", board.quote.cards[0], ALL)).toMatchObject({ kind: "quote" })
    expect(dropStep("decide", card(), ALL)).toMatchObject({ kind: "accept", draft: true })
    expect(dropStep("decide", card({ status: "Sent" }), ALL)).toMatchObject({ kind: "accept", draft: false })
    expect(dropStep("work", card({ status: "Not Started" }), ALL)).toMatchObject({ kind: "invoice", start: true })
    expect(dropStep("work", card({ status: "In Progress", amountMinor: 0 }), ALL)).toBeNull()
    expect(dropStep("collect", card({ status: "Unpaid" }), ALL)).toMatchObject({ kind: "pay" })
    for (const key of BOARD_COLUMNS) {
      expect(dropStep(key, card(), NONE)).toBeNull()
      expect(cardStep(key, card(), NONE)).toBeNull()
    }
  })
})

describe("one family of pages", () => {
  const access = { can: ALL, archive: false, employee: false, tabs: [{ label: "Board", href: "/dashboard/business-development" }, { label: "Payments", href: "/dashboard/payments" }] }
  it("shows the same tabs everywhere, and Record payment only where money can come in", () => {
    const html = markup(BdPage, { title: "Payments", access, section: "/dashboard/payments", children: null })
    expect(text(html)).toContain("Record payment")
    // Money pages ask whether an invoice is unpaid; Quotations/Enquiries/Work/Companies lists never offer it,
    // even when another company owes money or a company is named.
    for (const section of ["/dashboard/invoices", "/dashboard/business-development"])
      expect(text(markup(BdPage, { title: "Money", access, section, children: null })), section).toContain("asks if an invoice is unpaid")
    for (const section of ["/dashboard/quotations", "/dashboard/enquiries", "/dashboard/work"])
      for (const payFrom of [undefined, { id: "c1", name: "Acme" }]) {
        const page = text(markup(BdPage, { title: "List", access, section, payFrom, children: null }))
        expect(page, `${section} ${payFrom ? "company" : "org-wide"}`).not.toContain("asks if an invoice is unpaid")
        expect(page, section).not.toContain("Record payment")
      }
    expect(text(markup(BdPage, { title: "Companies", access, section: "/dashboard/companies", children: null }))).not.toContain("asks if an invoice is unpaid")
    // A company's own page and an invoice do offer it, for that company.
    for (const section of ["/dashboard/companies", "/dashboard/invoices"])
      expect(text(markup(BdPage, { title: "Acme", access, section, payFrom: { id: "c1", name: "Acme" }, children: null })), section).toContain("asks if an invoice is unpaid")
    expect(html).toMatch(/aria-current="page"[^>]*>\s*Payments|href="\/dashboard\/payments"[^>]*aria-current="page"/)
    expect(text(markup(BdPage, { title: "Payments", access: { ...access, can: NONE }, children: null }))).not.toContain("Record payment")
    expect(text(markup(BdPage, { title: "Archived", access, payFrom: null, children: null }))).not.toContain("Record payment")
  })
  it("every Business Development page uses it, and none draws its own list twice for phones", () => {
    const pages = [
      "business-development", "companies", "companies/[id]", "companies/[id]/balance", "enquiries", "enquiries/[id]", "quotations", "quotations/[id]",
      "work", "work/[id]", "invoices", "invoices/[id]", "payments", "payments/new",
    ]
    for (const p of pages) {
      const src = readFileSync(`src/app/(app)/dashboard/${p}/page.tsx`, "utf8")
      expect(src, p).toContain("access={access}")
      expect(src, p).toContain("section=")
      expect(src, p).not.toContain("sm:hidden")
    }
  })
  it("the list links each record once and says what is missing when it is empty", () => {
    const row = { id: "1", href: "/x/1", title: "Acme", facts: ["01/12/2026", null, false] }
    const html = markup(BdList, { label: "Invoices", rows: [row], tabs: { value: "Paid", items: statusTabs("/x", ["Paid"]) }, empty: { title: "None" } })
    expect(html.match(/href="\/x\/1"/g)).toHaveLength(1)
    expect(html).toContain('href="/x?status=Paid"')
    expect(text(markup(BdList, { label: "Invoices", rows: [], empty: { title: "No invoices yet" } }))).toContain("No invoices yet")
  })
})

describe("the next free record ID", () => {
  it("goes on from the last one with digits and skips what is taken", () => {
    expect(nextFreeNumber([], "2026-12-25", "INC")).toBe("INC-2026-0001")
    expect(nextFreeNumber(["INC-009", "Bonus"], "2026-12-25", "INC")).toBe("INC-010")
    expect(nextFreeNumber(["A-2", "A-1"], "2026-12-25", "INC")).toBe("A-3")
  })
})
