"use client"

import { useRef, useState } from "react"
import { toast } from "sonner"
import { useRedraw } from "@/components/business-development/use-redraw"
import { confirmDialog } from "@/components/confirm-dialog"
import { Spinner } from "@/components/ui/spinner"
import { markQuotationSentAction, quotationStatusAction } from "../business-development/actions"
import { showTip } from "@/lib/next-step-tip"
import { quotationWasSent } from "@/lib/quotation-sent"

/**
 * Mark-as-sent with a short client timeout + status verification.
 *
 * The old plain form waited up to the generic 45 s save timeout, then told staff the save had
 * probably failed — while the server transaction often committed seconds later (false negative:
 * quotation showed Sent on refresh, and a retry wrote a second Sent history row). Now:
 *  - the button optimistically shows the in-flight/sent state immediately;
 *  - after 12 s without an answer it stops waiting and VERIFIES the quotation status with a
 *    lightweight read, polling a few times, instead of declaring failure. The same when the connection drops;
 *  - the server action itself is idempotent, so pressing again after a late success is a no-op
 *    success rather than an error or a duplicate history row.
 */
const MARK_SENT_TIMEOUT_MS = 12_000
const VERIFY_POLLS = 4
const VERIFY_DELAY_MS = 3_000

type Phase = "idle" | "sending" | "checking" | "sent"

export function MarkSentButton({
  quotationId,
  quoteNumber,
  className,
  children = "Sent",
}: {
  quotationId: string
  quoteNumber: string
  className?: string
  children?: React.ReactNode
}) {
  const redraw = useRedraw()
  const [phase, setPhaseState] = useState<Phase>("idle")
  const phaseRef = useRef<Phase>("idle")
  const setPhase = (p: Phase) => {
    phaseRef.current = p
    setPhaseState(p)
  }
  const settled = useRef(false)

  const succeed = () => {
    if (settled.current) return
    settled.current = true
    setPhase("sent")
    quotationWasSent(quotationId)
    const tip = showTip({
      flow: "quotation",
      done: "Quotation sent",
      next: "Record the client's answer when it comes.",
      action: { label: "Record answer", href: `/dashboard/quotations/${quotationId}?open=answer` },
      about: quotationId,
    })
    if (!tip) toast.success(`Quotation ${quoteNumber} marked as sent.`, { id: `quotation-sent-${quotationId}`, duration: 4000 })
    redraw()
  }
  const fail = (message: string) => {
    if (settled.current) return
    settled.current = true
    setPhase("idle")
    toast.error(message)
  }

  async function verify() {
    if (settled.current || phaseRef.current !== "sending") return
    setPhase("checking")
    let unreachable = 0
    for (let i = 0; i < VERIFY_POLLS && unreachable < 2; i++) {
      await new Promise((r) => setTimeout(r, i ? VERIFY_DELAY_MS : 500))
      if (settled.current) return
      const status = await quotationStatusAction(quotationId).catch(() => null)
      if (!status) unreachable++
      if (status?.ok && status.status && status.status !== "Draft") return succeed()
      if (status?.ok && status.status === "Draft" && i === VERIFY_POLLS - 1)
        return fail(`Quotation ${quoteNumber} is still a draft — the save did not go through. Press Sent again; retrying is safe.`)
    }
    fail(
      `Could not confirm whether quotation ${quoteNumber} was marked as sent. Refresh the page to check before trying again — retrying is safe either way.`,
    )
  }

  async function onClick() {
    if (phase !== "idle") return
    if (!(await confirmDialog({
        title: `Mark quotation ${quoteNumber} as sent?`,
        description: "This only changes the status. Meptor does not email the quotation: send it to the client yourself.",
      }))) return
    settled.current = false
    setPhase("sending") // optimistic: the row reads as in-flight/sent from the click, not from the server reply
    const work = markQuotationSentAction(quotationId)
    // If the original request lands after the timeout, its result still wins over the polling below.
    const timer = setTimeout(verify, MARK_SENT_TIMEOUT_MS)
    void work
      .finally(() => clearTimeout(timer))
      .then((r) => (r.ok ? succeed() : phaseRef.current === "sending" && fail(r.error)), verify)
  }

  const busy = phase === "sending" || phase === "checking"
  return (
    <button type="button" className={className} disabled={busy || phase === "sent"} aria-busy={busy} onClick={onClick}>
      {busy && <Spinner aria-hidden className="mr-1.5 inline size-3.5 align-[-2px]" />}
      {phase === "sent" ? "Sent ✓" : phase === "checking" ? "Checking…" : phase === "sending" ? "Sending…" : children}
    </button>
  )
}
