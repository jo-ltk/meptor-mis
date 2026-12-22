/** R8, final round of 2026-12-22, screen side: hanging buttons, the bell's first paint, texts and counts that explain themselves. */
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { QueryClientProvider } from "@tanstack/react-query"
import { createElement as h } from "react"
import { renderToStaticMarkup, renderToString } from "react-dom/server"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }))

import { LeadKpis } from "@/app/(app)/dashboard/lead-figures"
import { InvoiceStep, invoiceStepText, WorkStatusProvider } from "@/app/(app)/dashboard/work/[id]/live-status"
import { NotificationBell } from "@/components/notifications/notification-bell"
import { adjustFigures, applyLeadEdits, factAfterEdit, type LeadFact, type LeadFigureNumbers } from "@/lib/lead-figures"
import { bellCookieCount, bellCookieValue } from "@/lib/notifications/badge-cookie"
import { makeQueryClient } from "@/lib/query/api"
import { ACTION_TIMEOUT_MESSAGE, answerOf } from "@/lib/use-action"

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []))
const text = (html: string) => html.replace(/<[^>]+>/g, "").replace(/\s+/g, " ")

describe("R8-03 no button can hang on a popup or a lost answer", () => {
  afterEach(() => vi.useRealTimers())

  it("no popup is opened inside a React transition anywhere in the app", () => {
    for (const f of files("src")) {
      const code = readFileSync(f, "utf8")
      if (!code.includes("useTransition")) continue
      for (const m of code.matchAll(/\bstart(?:Transition|\w*)\(\s*async[\s\S]{0,600}?(?:confirmDialog|confirmWithReason)\(/g))
        expect.fail(`${f}: ${m[0].slice(0, 80)}`)
    }
  })

  it("the shared popup waits for the caller's transition to end before it opens", () => {
    const code = readFileSync("src/components/confirm-dialog.tsx", "utf8")
    expect(code.match(/await outsideTransition\(\)/g)).toHaveLength(2)
  })

  it("an action that never answers ends with a message instead of 'Deleting…' for good", async () => {
    vi.useFakeTimers()
    const answer = answerOf(() => new Promise<{ ok: true; data: string }>(() => {}))
    await vi.advanceTimersByTimeAsync(15_001)
    expect(await answer).toEqual({ ok: false, error: ACTION_TIMEOUT_MESSAGE })
  })

  it("a dropped connection is an error, and a real answer passes through", async () => {
    expect(await answerOf(() => Promise.reject(new Error("Failed to fetch")) as Promise<{ ok: true }>)).toMatchObject({ ok: false })
    expect(await answerOf(() => Promise.resolve({ ok: true as const, data: 1 }))).toEqual({ ok: true, data: 1 })
  })
})

describe("R8-04 the bell", () => {
  const bell = (initialUnread: number | null) =>
    renderToString(h(QueryClientProvider, { client: makeQueryClient() }, h(NotificationBell, { email: "a@example.com", organisationId: "org-1", initialUnread })))
  it("has its number in the server's own HTML, without a pale stand-in", () => {
    expect(bell(3)).toContain('aria-label="Notifications, 3 new"')
    expect(bell(3)).not.toContain("badge-placeholder")
    expect(bell(0)).toContain('aria-label="Notifications"')
    expect(bell(0)).not.toContain("badge-placeholder")
  })
  it("never shows one person's or organisation's number to another, nor a made-up one", () => {
    const v = bellCookieValue("A@example.com", "org-1", 4)
    expect(bellCookieCount(v, "a@example.com", "org-1")).toBe(4)
    expect(bellCookieCount(v, "a@example.com", "org-2")).toBeNull()
    expect(bellCookieCount(v, "b@example.com", "org-1")).toBeNull()
    expect(v).not.toContain("example")
    for (const bad of [undefined, "", "x", "<b>.3", `${v}9999`]) expect(bellCookieCount(bad, "a@example.com", "org-1")).toBeNull()
  })
})

describe("R8-07 texts and counts", () => {
  it("the work page never asks for a status the work order already has", () => {
    const all = { finance: true, canStart: true, fullyInvoiced: false }
    expect(invoiceStepText("Not Started", all)).toMatch(/Set its status to In Progress/)
    for (const status of ["In Progress", "On Hold", "Completed"]) {
      expect(invoiceStepText(status, all)).toBeNull()
      expect(invoiceStepText(status, { ...all, finance: false })).toMatch(/finance role/)
    }
    expect(invoiceStepText("Cancelled", all)).toMatch(/cancelled/)
    expect(invoiceStepText("Not Started", { ...all, canStart: false })).not.toMatch(/above/)
    const page = (status: string) =>
      renderToStaticMarkup(h(WorkStatusProvider, { status, children: h(InvoiceStep, { ...all, children: "FORM" }) }))
    expect(page("In Progress")).toBe("FORM")
    expect(page("Not Started")).not.toContain("FORM")
  })

  const numbers: LeadFigureNumbers = { total: 5, google: 5, meta: 0, won: 1, lost: 0, open: 4, overdue: 0, standing: { open: 4, on_hold: 0, won: 1, lost: 0 } }
  const show = (n: LeadFigureNumbers) =>
    text(renderToStaticMarkup(h(LeadKpis, { numbers: n, adsLabel: null, wonLabel: "Joined", periodName: "December", plural: "candidate leads" })))
  it("Total 5 and Open 4 are brought together on the page", () => {
    expect(show(numbers)).toContain("All candidate leads now: 5 = 4 open + 0 on hold + 1 joined + 0 lost")
  })
  it("the explanation follows an archive and a stage change at once", () => {
    const fact: LeadFact = { id: "a", listed: true, inPeriod: true, platform: "google", won: false, lost: false, open: true, overdue: false, category: "open" }
    expect(adjustFigures(numbers, [fact]).standing).toEqual({ open: 3, on_hold: 0, won: 1, lost: 0 })
    const after = factAfterEdit(
      fact,
      { enquiryDate: "2026-12-10", platform: null, category: "on_hold", stageChangedOn: "2026-12-22", followUp: null },
      { from: "2026-12-01", to: "2026-12-31", today: "2026-12-22", platform: null },
    )
    const now = applyLeadEdits(numbers, [{ before: fact, after }])
    expect(now.standing).toEqual({ open: 3, on_hold: 1, won: 1, lost: 0 })
    expect(now.open).toBe(3)
  })
})
