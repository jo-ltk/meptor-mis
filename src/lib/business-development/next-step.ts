/** What to do next with a Business Development record. Pure: the board, every list and every record page ask the same question here. */
import { addDays, daysBetween } from "@/lib/dates"
import type { Board, BoardCard, Track } from "./flow"

export const STAGES = ["enquiry", "quotation", "work", "invoice", "paid"] as const
export type Stage = (typeof STAGES)[number]

export type Can = { manage: boolean; finance: boolean; write: boolean }

/** One press of the main button. Everything the popup needs to name the record; the rest it loads when opened. */
export type Step =
  | { kind: "call"; enquiryId: string; name: string; taskId?: string; todo?: string }
  | { kind: "quote"; enquiryId: string; name: string }
  | { kind: "send"; quotationId: string; name: string }
  | { kind: "accept"; quotationId: string; name: string; draft: boolean }
  | { kind: "start"; workId: string; name: string }
  | { kind: "finish"; workId: string; name: string; invoice: boolean }
  | { kind: "invoice"; workId: string; name: string; start: boolean }
  | { kind: "pay"; companyId: string; invoiceId?: string; name: string }

export const STEP_LABEL: Record<Step["kind"], string> = {
  call: "Log call",
  quote: "Make quotation",
  send: "Mark as sent",
  accept: "Client said yes",
  start: "Start work",
  finish: "Work is done",
  invoice: "Create invoice",
  pay: "Record payment",
}

export const ENQUIRY_CLOSED = ["Not Interested", "Closed - No Response"]
/** Open enquiries that still need a quotation. */
export const TO_QUOTE = ["New", "Follow-up Required", "Interested"]

export function enquiryStep(x: { id: string; status: string; company: string }, can: Can): Step | null {
  return can.manage && TO_QUOTE.includes(x.status) ? { kind: "quote", enquiryId: x.id, name: x.company } : null
}

export function quotationStep(x: { id: string; status: string; number: string }, can: Can): Step | null {
  if (!can.manage) return null
  if (x.status === "Draft") return { kind: "send", quotationId: x.id, name: x.number }
  if (x.status === "Sent") return { kind: "accept", quotationId: x.id, name: x.number, draft: false }
  return null
}

export function workStep(x: { id: string; status: string; number: string; remainingMinor: number }, can: Can): Step | null {
  const bill = can.finance && x.remainingMinor > 0
  if (x.status === "Not Started" || x.status === "On Hold") return can.write ? { kind: "start", workId: x.id, name: x.number } : null
  if (x.status === "In Progress" && can.write) return { kind: "finish", workId: x.id, name: x.number, invoice: bill }
  if (x.status === "Cancelled") return null
  return bill ? { kind: "invoice", workId: x.id, name: x.number, start: false } : null
}

export function invoiceStep(x: { id: string; companyId: string; number: string; outstandingMinor: number }, can: Can): Step | null {
  return can.finance && x.outstandingMinor > 0 ? { kind: "pay", companyId: x.companyId, invoiceId: x.id, name: x.number } : null
}

const OPEN_QUOTE = ["Draft", "Sent"]
/** The quotation the deal goes on with: the accepted one, or else the newest that is still open. */
const liveQuote = (t: Track) => t.quotes.find((q) => q.status === "Accepted") ?? t.quotes.find((q) => OPEN_QUOTE.includes(q.status))
const liveWork = (t: Track) => t.work.find((w) => w.status !== "Cancelled")

/** What the whole deal is waiting for, whichever of its records is open. */
export function dealStep(t: Track, can: Can): Step | null {
  const quote = liveQuote(t),
    work = liveWork(t),
    unpaid = t.invoices.find((i) => i.outstandingMinor > 0)
  if (work) return workStep(work, can) ?? (unpaid ? invoiceStep({ ...unpaid, companyId: t.companyId }, can) : null)
  if (quote) return quotationStep(quote, can)
  // "Quoted" without an open quotation: the client refused it or it expired, so a new one is next.
  const status = t.enquiryStatus === "Quoted" ? "Interested" : t.enquiryStatus
  return t.enquiryId ? enquiryStep({ id: t.enquiryId, status, company: t.company }, can) : null
}

export const BOARD_COLUMNS = ["quote", "decide", "work", "collect"] as const satisfies (keyof Board)[]
export type BoardKey = (typeof BOARD_COLUMNS)[number]

/** The button on a card of the board. */
export function cardStep(column: BoardKey, c: BoardCard, can: Can): Step | null {
  const number = c.title ?? ""
  if (column === "quote") return can.manage ? { kind: "quote", enquiryId: c.id, name: c.company } : null
  if (column === "decide") return quotationStep({ id: c.id, status: c.status, number }, can)
  if (column === "work") return workStep({ id: c.id, status: c.status, number, remainingMinor: c.amountMinor ?? 0 }, can)
  return invoiceStep({ id: c.id, companyId: c.companyId, number, outstandingMinor: c.amountMinor ?? 0 }, can)
}

/** What letting go of a card over the next column does: the step that really puts it there. */
export function dropStep(column: BoardKey, c: BoardCard, can: Can): Step | null {
  const number = c.title ?? ""
  if (column === "decide") return can.manage ? { kind: "accept", quotationId: c.id, name: number, draft: c.status === "Draft" } : null
  if (column === "work")
    return can.finance && (c.amountMinor ?? 0) > 0 ? { kind: "invoice", workId: c.id, name: number, start: c.status === "Not Started" } : null
  return cardStep(column, c, can)
}

export type TrackStop = { stage: Stage; label: string; state: "done" | "now" | "later" | "stopped"; href: string | null; note: string }

/** The five stops of a deal. The first one that is not finished is "now". */
export function trackStops(t: Track): TrackStop[] {
  const quote = liveQuote(t) ?? t.quotes[0],
    work = liveWork(t) ?? t.work[0],
    unpaid = t.invoices.find((i) => i.outstandingMinor > 0),
    invoice = unpaid ?? t.invoices.at(-1)
  const invoiced = !!work && t.invoices.length > 0 && work.remainingMinor <= 0
  const stops = [
    { stage: "enquiry", label: "Enquiry", done: !!liveQuote(t), href: t.enquiryId && `/dashboard/enquiries/${t.enquiryId}`, note: t.enquiryStatus },
    {
      stage: "quotation",
      label: "Quotation",
      done: quote?.status === "Accepted",
      href: quote && `/dashboard/quotations/${quote.id}`,
      note: quote ? `${quote.number} · ${quote.status}` : "",
    },
    {
      stage: "work",
      label: "Work",
      done: work?.status === "Completed",
      href: work && `/dashboard/work/${work.id}`,
      note: work ? `${work.number} · ${work.status}` : "",
    },
    {
      stage: "invoice",
      label: "Invoice",
      done: invoiced,
      href: invoice && `/dashboard/invoices/${invoice.id}`,
      note: t.invoices.length > 1 ? `${t.invoices.length} invoices` : (invoice?.number ?? ""),
    },
    { stage: "paid", label: "Paid", done: invoiced && !unpaid, href: null, note: t.invoices.length ? (unpaid ? "Waiting for money" : "Received") : "" },
  ] as const
  const stopped = ENQUIRY_CLOSED.includes(t.enquiryStatus)
  const now = stops.findIndex((x) => !x.done)
  return stops.map(({ done, href, ...x }, i) => ({
    ...x,
    href: href || null,
    state: done ? "done" : i !== now ? "later" : stopped ? "stopped" : "now",
  }))
}

/** The number after `last`: its last run of digits plus one, keeping leading zeros ("INV-2026-009" → "INV-2026-010"). */
export function followingNumber(last: string): string | null {
  const m = /^(.*?)(\d+)(\D*)$/.exec(last.trim())
  if (!m || m[2].length > 15) return null
  return `${m[1]}${String(Number(m[2]) + 1).padStart(m[2].length, "0")}${m[3]}`
}

/** The next numbers to try, first free one wins. Without an earlier invoice (or one without digits) a new series starts. */
export function invoiceNumberCandidates(last: string | null, today: string, count = 25, prefix = "INV"): string[] {
  const out: string[] = []
  let next = (last && followingNumber(last)) || `${prefix}-${today.slice(0, 4)}-0001`
  while (out.length < count) {
    out.push(next)
    next = followingNumber(next)!
  }
  return out
}

/** The number after the last one that has digits, free among `used`. "" when none of the next ones is. */
export function nextFreeNumber(used: string[], today: string, prefix: string): string {
  const last = used.findLast((x) => followingNumber(x)) ?? null
  return invoiceNumberCandidates(last, today, 50, prefix).find((x) => !used.includes(x)) ?? ""
}

export const DEFAULT_TERM_DAYS = 15

/** Due date with the same number of days as the previous invoice, or 15 days. */
export function suggestedDueDate(invoiceDate: string, previous: { invoiceDate: string; dueDate: string | null } | null): string {
  const days = previous?.dueDate ? daysBetween(previous.invoiceDate, previous.dueDate) : DEFAULT_TERM_DAYS
  return addDays(invoiceDate, days >= 0 ? days : DEFAULT_TERM_DAYS)
}

export type OpenInvoice = { id: string; number: string; currency: string; invoiceDate: string; dueDate: string | null; outstandingMinor: number }

/** The server accepts at most this many invoices per payment. */
export const MAX_SPLIT = 20

/** Puts a payment on the chosen invoice first and then on the oldest ones. What is left over stays unapplied. */
export function spreadPayment(amountMinor: number, invoices: OpenInvoice[], currency: string, chosen?: string): Record<string, number> {
  const age = (x: OpenInvoice) => `${x.id === chosen ? 0 : 1}${x.dueDate ?? x.invoiceDate}${x.invoiceDate}${x.number}`
  const out: Record<string, number> = {}
  let left = amountMinor
  for (const x of invoices.filter((i) => i.currency === currency).sort((a, b) => (age(a) < age(b) ? -1 : 1)).slice(0, MAX_SPLIT)) {
    if (left <= 0) break
    out[x.id] = Math.min(left, x.outstandingMinor)
    left -= out[x.id]
  }
  return out
}
