export const ENQUIRY_STATUSES = ["New", "Follow-up Required", "Interested", "Quoted", "Work Confirmed", "Not Interested", "Closed - No Response"] as const
export const FOLLOW_UP_OUTCOMES = ["No Response", "Connected", "Callback Requested", "Interested", "Not Interested", "Other"] as const
export const QUOTATION_STATUSES = ["Draft", "Sent", "Accepted", "Rejected", "Expired"] as const
export const WORK_STATUSES = ["Not Started", "In Progress", "On Hold", "Completed", "Cancelled"] as const

export type FollowUpOutcome = (typeof FOLLOW_UP_OUTCOMES)[number]

export function validateFollowUp(outcome: FollowUpOutcome, nextAction: string | null | undefined, currentStatus: string) {
  if (currentStatus === "Closed - No Response" || currentStatus === "Not Interested") throw new Error("Reopen this enquiry before adding a follow-up.")
  if (outcome === "Callback Requested" && !nextAction?.trim()) throw new Error("A callback requires a next action.")
}

export function statusAfterFollowUp(outcome: FollowUpOutcome, noResponseCount: number) {
  if (outcome === "No Response") return noResponseCount >= 3 ? "Closed - No Response" : "Follow-up Required"
  if (outcome === "Interested") return "Interested"
  if (outcome === "Not Interested") return "Not Interested"
  if (outcome === "Callback Requested") return "Follow-up Required"
  return "Follow-up Required"
}

export function parseMinorAmount(value: string) {
  const normalized = value.trim().replace(/,/g, "")
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) throw new Error("Enter a positive amount with up to two decimal places.")
  const [whole, fraction = ""] = normalized.split(".")
  const minor = Number(whole) * 100 + Number(fraction.padEnd(2, "0"))
  if (!Number.isSafeInteger(minor) || minor <= 0) throw new Error("Amount is outside the supported range.")
  return minor
}

export function formatMinorAmount(amountMinor: number, currency: string) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency }).format(amountMinor / 100)
}

export type AllocationEvent = {
  amountMinor: number
  paymentDate: string
  allocatedAt: Date | string
  createdAt: Date | string
  reversalOf?: string | null
  id: string
}

/** Computes invoice balance from events known by the report end; later corrections don't rewrite history. */
export function outstandingAt(invoiceMinor: number, invoiceDate: string, periodEnd: string, events: AllocationEvent[]) {
  if (invoiceDate > periodEnd) return 0
  const cutoff = new Date(`${periodEnd}T23:59:59.999+05:30`).getTime()
  const known = events.filter((e) => new Date(e.createdAt).getTime() <= cutoff && new Date(e.allocatedAt).getTime() <= cutoff && e.paymentDate <= periodEnd)
  const netAllocated = known.reduce((sum, e) => sum + (e.reversalOf ? -e.amountMinor : e.amountMinor), 0)
  return Math.max(invoiceMinor - netAllocated, 0)
}

export function validateAllocation(amountMinor: number, paymentRemainderMinor: number, invoiceRemainderMinor: number) {
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) throw new Error("Allocation must be a positive amount.")
  if (amountMinor > paymentRemainderMinor) throw new Error("Allocation exceeds the unallocated payment balance.")
  if (amountMinor > invoiceRemainderMinor) throw new Error("Allocation exceeds the invoice balance.")
}

export function validateInvoiceTotal(amountMinor: number, invoicedMinor: number, agreedMinor: number) {
  if (![amountMinor, invoicedMinor, agreedMinor].every(Number.isSafeInteger) || amountMinor <= 0 || invoicedMinor < 0 || agreedMinor <= 0)
    throw new Error("Invoice amounts are outside the supported range.")
  if (amountMinor > agreedMinor - invoicedMinor)
    throw new Error("Total invoices cannot exceed the work order amount.")
}

export function normaliseContact(value: string | null | undefined) {
  return value?.trim().toLowerCase().replace(/[\s()-]+/g, "") || null
}
