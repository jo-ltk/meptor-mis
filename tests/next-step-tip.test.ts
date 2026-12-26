/** The next-step tip after a key action (lib/next-step-tip.ts): one at a time, gone once the step is done, and never again when asked. */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { candidateLink, closeTip, currentTip, neverAgain, onTip, showTip, tipAfterSave, tipsFor, type Tip } from "@/lib/next-step-tip"
import { quotationStatusChanged, quotationWasSent } from "@/lib/quotation-sent"

const INVOICE = "11111111-2222-3333-4444-555555555555"
const tip = (over: Partial<Tip> = {}): Tip => ({
  flow: "candidate",
  done: "Candidate added",
  next: "Don't forget to set a follow-up.",
  action: { label: "Set follow-up", href: candidateLink("c1", "follow-up") },
  about: "c1",
  ...over,
})
let stored: Map<string, string>
let end: () => void
beforeEach(() => {
  stored = new Map()
  vi.stubGlobal("window", {
    location: { pathname: "/dashboard/candidates/new" },
    localStorage: { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, v) },
  })
  end = tipsFor("Asha@Example.com")
  closeTip()
})

describe("next-step tip", () => {
  it("shows one at a time: a new one replaces the one before", () => {
    const seen = vi.fn()
    const stop = onTip(seen)
    expect(showTip(tip())).toBe(true)
    expect(showTip(tip({ flow: "shared", done: "CV shared with employer", about: "s1" }))).toBe(true)
    expect(currentTip()?.flow).toBe("shared")
    expect(seen).toHaveBeenCalledTimes(2)
    stop()
  })

  it("goes when its own step is done some other way, not when another record is saved", () => {
    showTip(tip())
    closeTip("c2")
    expect(currentTip()?.about).toBe("c1")
    closeTip("c1")
    expect(currentTip()).toBeNull()
  })

  it("goes with the session it belongs to", () => {
    showTip(tip())
    end()
    expect(currentTip()).toBeNull()
  })

  it("'never again' counts for this person and this flow only, and stores nothing about the record", () => {
    showTip(tip())
    neverAgain()
    expect([...stored]).toEqual([["meptor-mis:tip-off:asha@example.com:candidate", "true"]])
    showTip(tip({ flow: "shared", about: "s1" }))
    expect(showTip(tip()), "the caller then says 'saved' as usual").toBe(false)
    expect(currentTip(), "and the tip of the step before is gone too").toBeNull()
    expect(showTip(tip({ flow: "shared", about: "s1" }))).toBe(true)
    tipsFor("other@example.com")
    expect(showTip(tip())).toBe(true)
  })

  it("does not send anybody to the page they are on", () => {
    const paid = tipAfterSave("/dashboard/payments", "recorded")!
    expect(showTip(paid)).toBe(true)
    window.location.pathname = "/dashboard"
    expect(showTip(paid)).toBe(false)
  })

  it("belongs to a new invoice and a recorded payment, not to other saves", () => {
    expect(tipAfterSave(`/dashboard/invoices/${INVOICE}`, "created")).toMatchObject({
      done: "Invoice created",
      about: INVOICE,
      action: { href: `/dashboard/invoices/${INVOICE}?open=payment` },
    })
    for (const [path, saved] of [
      [`/dashboard/invoices/${INVOICE}`, "updated"],
      [`/dashboard/quotations/${INVOICE}`, "created"],
      [`/dashboard/work/${INVOICE}`, "created"],
      ["/dashboard/payments", "reversed"],
      ["/dashboard/payments", null],
    ] as const)
      expect(tipAfterSave(path, saved), `${path} ${saved}`).toBeNull()
  })

  it("'Quotation sent' goes once the client's answer is recorded", () => {
    const sent = tip({ flow: "quotation", about: "q1" })
    quotationWasSent("q1")
    showTip(sent)
    quotationStatusChanged("q2", "Accepted")
    expect(currentTip()).toBe(sent)
    quotationStatusChanged("q1", "Rejected")
    expect(currentTip()).toBeNull()
  })
})
