import { numberFormat } from "@/lib/intl"
import { MONEY_MAX, moneyTooLarge } from "@/lib/money-input"

/** What an invoice said when its edit form was opened: invoices have no "last changed" time. */
export const invoiceVersion = (i: { invoiceNumber: string; invoiceDate: string; dueDate: string | null; amountMinor: number }) =>
  JSON.stringify([i.invoiceNumber, i.invoiceDate, i.dueDate, i.amountMinor])

/** An edit form was opened before somebody else saved the same record. */
export const CHANGED_SINCE_OPENED =
  "This record was changed by someone else. Reload the page to see the latest version, then make your change again."

/** A validation/business-rule failure whose message is safe and meant for the user. */
export class BusinessRuleError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "BusinessRuleError"
  }
}

export const ENQUIRY_STATUSES = [
  "New",
  "Follow-up Required",
  "Interested",
  "Quoted",
  "Work Confirmed",
  "Not Interested",
  "Closed - No Response",
] as const
export const FOLLOW_UP_OUTCOMES = ["No Response", "Connected", "Callback Requested", "Interested", "Not Interested", "Other"] as const
export const QUOTATION_STATUSES = ["Draft", "Sent", "Accepted", "Rejected", "Expired"] as const
export type QuotationStatus = (typeof QUOTATION_STATUSES)[number]
/** Where a quotation may go from each status. The server refuses anything else, and the decision panel offers exactly these. */
export const QUOTATION_TRANSITIONS: Record<QuotationStatus, readonly QuotationStatus[]> = {
  Draft: ["Sent", "Rejected", "Expired"],
  Sent: ["Accepted", "Rejected", "Expired"],
  Accepted: [],
  Rejected: [],
  Expired: [],
}
/** Ways to close a quotation without work, each with a required reason: what "Reject or expire" offers for this status. */
export const quotationClosings = (status: string) =>
  (QUOTATION_TRANSITIONS[status as QuotationStatus] ?? []).filter((x): x is "Rejected" | "Expired" => x === "Rejected" || x === "Expired")

export const WORK_STATUSES = ["Not Started", "In Progress", "On Hold", "Completed", "Cancelled"] as const
export const INVOICE_DISPLAY_STATUSES = ["Paid", "Partially paid", "Overdue", "Outstanding"] as const
export type InvoiceDisplayStatus = (typeof INVOICE_DISPLAY_STATUSES)[number]

/**
 * The status every invoice surface shows, computed from payment allocations as of `today` —
 * never the stored "Issued" status. A fully allocated invoice is "Paid" everywhere (register,
 * detail, company balance, assistant, export); the SQL in invoices.ts mirrors this exactly.
 */
export function invoiceDisplayStatus(
  amountMinor: number,
  allocatedMinor: number,
  dueDate: string | null | undefined,
  today: string,
): InvoiceDisplayStatus {
  if (amountMinor - allocatedMinor <= 0) return "Paid"
  if (allocatedMinor > 0) return "Partially paid"
  if (dueDate && dueDate < today) return "Overdue"
  return "Outstanding"
}

export type FollowUpOutcome = (typeof FOLLOW_UP_OUTCOMES)[number]

/** The one payment-method list every payment form offers (stored as this exact text). */
export const PAYMENT_METHODS = ["Cash", "UPI", "Bank transfer", "Card", "Cheque", "Other"] as const
export type PaymentMethod = (typeof PAYMENT_METHODS)[number]

const PAYMENT_METHOD_ALIASES: Record<string, PaymentMethod> = {
  cash: "Cash",
  upi: "UPI",
  "bank transfer": "Bank transfer",
  banktransfer: "Bank transfer",
  neft: "Bank transfer",
  rtgs: "Bank transfer",
  imps: "Bank transfer",
  card: "Card",
  "credit card": "Card",
  "debit card": "Card",
  cheque: "Cheque",
  check: "Cheque",
  other: "Other",
}

/** Canonical payment method for a submitted/legacy value ("Bank Transfer", "NEFT"), or null when blank/unknown. */
export function normalisePaymentMethod(value: string | null | undefined): PaymentMethod | null {
  const key = (value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, " ")
  return PAYMENT_METHOD_ALIASES[key] ?? PAYMENT_METHOD_ALIASES[key.replace(/ /g, "")] ?? null
}

export function validateFollowUp(outcome: FollowUpOutcome, nextAction: string | null | undefined, currentStatus: string) {
  if (currentStatus === "Closed - No Response" || currentStatus === "Not Interested")
    throw new BusinessRuleError("Reopen this enquiry before adding a follow-up.")
  if (outcome === "Callback Requested" && !nextAction?.trim()) throw new BusinessRuleError("A callback requires a next action.")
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
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) throw new BusinessRuleError("Enter a positive amount with up to two decimal places.")
  const [whole, fraction = ""] = normalized.split(".")
  const minor = Number(whole) * 100 + Number(fraction.padEnd(2, "0"))
  if (minor <= 0) throw new BusinessRuleError("Amount is outside the supported range.")
  if (minor > MONEY_MAX * 100) throw new BusinessRuleError(moneyTooLarge())
  return minor
}

/** Integer division rounding half away from zero (exact, BigInt). */
function divRound(n: bigint, d: bigint) {
  const neg = n < BigInt(0) !== d < BigInt(0)
  const a = n < BigInt(0) ? -n : n,
    b = d < BigInt(0) ? -d : d
  const q = (a * BigInt(2) + b) / (b * BigInt(2))
  return neg ? -q : q
}

/** Quantity with up to three decimals, stored as thousandths (1.5 → 1500). */
export function parseQuantity(value: string) {
  const normalized = value.trim().replace(/,/g, "")
  if (!/^\d+(?:\.\d{1,3})?$/.test(normalized)) throw new BusinessRuleError("Enter a positive quantity with up to three decimal places.")
  const [whole, fraction = ""] = normalized.split(".")
  const milli = Number(whole) * 1000 + Number(fraction.padEnd(3, "0"))
  if (!Number.isSafeInteger(milli) || milli <= 0 || milli > 1_000_000_000)
    throw new BusinessRuleError("Quantity is outside the supported range.")
  return milli
}

/** Tax rate in percent with up to two decimals, stored as basis points (18 → 1800). */
export function parseTaxRate(value: string) {
  const normalized = value.trim().replace(/%$/, "").trim()
  if (!normalized) return 0
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) throw new BusinessRuleError("Enter a tax rate between 0 and 100 with up to two decimals.")
  const [whole, fraction = ""] = normalized.split(".")
  const bp = Number(whole) * 100 + Number(fraction.padEnd(2, "0"))
  if (bp > 10000) throw new BusinessRuleError("Tax rate cannot exceed 100%.")
  return bp
}

/** Non-negative amount (discounts, unit prices that may be zero). */
export function parseNonNegativeMinorAmount(value: string) {
  const normalized = value.trim().replace(/,/g, "")
  if (!normalized) return 0
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) throw new BusinessRuleError("Enter an amount with up to two decimal places.")
  const [whole, fraction = ""] = normalized.split(".")
  const minor = Number(whole) * 100 + Number(fraction.padEnd(2, "0"))
  if (minor > MONEY_MAX * 100) throw new BusinessRuleError(moneyTooLarge())
  return minor
}

export type QuoteLineInput = {
  description: string
  quantityMilli: number
  unitPriceMinor: number
  discountMinor: number
  taxRateBp: number
}
export type QuoteLine = QuoteLineInput & { grossMinor: number; netMinor: number; taxMinor: number; totalMinor: number }

/**
 * Exact quotation line maths in integer minor units (never floating point):
 *   gross = round(quantity × unit price)      (half away from zero, to the minor unit)
 *   net   = gross − line discount             (discount may not exceed gross)
 *   tax   = round(net × rate)                 (rate in basis points)
 *   total = net + tax
 * Quotation totals are the sums of the line values, so the grand total always equals the sum of line totals.
 */
export function computeQuoteLine(line: QuoteLineInput): QuoteLine {
  const description = line.description.trim()
  if (!description) throw new BusinessRuleError("Each quotation item needs a description.")
  if (!Number.isSafeInteger(line.quantityMilli) || line.quantityMilli <= 0)
    throw new BusinessRuleError("Each quotation item needs a positive quantity.")
  if (!Number.isSafeInteger(line.unitPriceMinor) || line.unitPriceMinor < 0) throw new BusinessRuleError("Unit price cannot be negative.")
  if (!Number.isSafeInteger(line.discountMinor) || line.discountMinor < 0) throw new BusinessRuleError("Discount cannot be negative.")
  if (!Number.isInteger(line.taxRateBp) || line.taxRateBp < 0 || line.taxRateBp > 10000)
    throw new BusinessRuleError("Tax rate must be between 0% and 100%.")
  const gross = divRound(BigInt(line.quantityMilli) * BigInt(line.unitPriceMinor), BigInt(1000))
  if (BigInt(line.discountMinor) > gross) throw new BusinessRuleError(`Discount on "${description.slice(0, 40)}" exceeds the line amount.`)
  const net = gross - BigInt(line.discountMinor)
  const tax = divRound(net * BigInt(line.taxRateBp), BigInt(10000))
  const total = net + tax
  if (total > BigInt(Number.MAX_SAFE_INTEGER)) throw new BusinessRuleError("Quotation item amount is outside the supported range.")
  return { ...line, description, grossMinor: Number(gross), netMinor: Number(net), taxMinor: Number(tax), totalMinor: Number(total) }
}

export function computeQuoteTotals(inputs: QuoteLineInput[]) {
  if (!inputs.length) throw new BusinessRuleError("Add at least one quotation item.")
  if (inputs.length > 50) throw new BusinessRuleError("A quotation can have at most 50 items.")
  const lines = inputs.map(computeQuoteLine)
  const sum = (pick: (l: QuoteLine) => number) => lines.reduce((acc, l) => acc + pick(l), 0)
  const subtotalMinor = sum((l) => l.grossMinor),
    discountMinor = sum((l) => l.discountMinor),
    taxMinor = sum((l) => l.taxMinor),
    totalMinor = sum((l) => l.totalMinor)
  if (![subtotalMinor, discountMinor, taxMinor, totalMinor].every(Number.isSafeInteger))
    throw new BusinessRuleError("Quotation total is outside the supported range.")
  if (totalMinor > MONEY_MAX * 100) throw new BusinessRuleError(moneyTooLarge())
  if (totalMinor <= 0) throw new BusinessRuleError("The quotation total must be greater than zero.")
  return { lines, subtotalMinor, discountMinor, taxMinor, totalMinor }
}

export function formatMinorAmount(amountMinor: number, currency: string) {
  return numberFormat({ style: "currency", currency }).format(amountMinor / 100)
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
  const known = events.filter(
    (e) => new Date(e.createdAt).getTime() <= cutoff && new Date(e.allocatedAt).getTime() <= cutoff && e.paymentDate <= periodEnd,
  )
  const netAllocated = known.reduce((sum, e) => sum + (e.reversalOf ? -e.amountMinor : e.amountMinor), 0)
  return Math.max(invoiceMinor - netAllocated, 0)
}

export function validateAllocation(amountMinor: number, paymentRemainderMinor: number, invoiceRemainderMinor: number) {
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) throw new BusinessRuleError("Enter an amount above 0 for each invoice.")
  if (amountMinor > paymentRemainderMinor) throw new BusinessRuleError("This is more than the money left in this payment.")
  if (amountMinor > invoiceRemainderMinor) throw new BusinessRuleError("This is more than the invoice still needs. It may be paid already. Close this and open it again to see.")
}

export function validateInvoiceTotal(amountMinor: number, invoicedMinor: number, agreedMinor: number) {
  if (![amountMinor, invoicedMinor, agreedMinor].every(Number.isSafeInteger) || amountMinor <= 0 || invoicedMinor < 0 || agreedMinor <= 0)
    throw new BusinessRuleError("Invoice amounts are outside the supported range.")
  if (amountMinor > agreedMinor - invoicedMinor) throw new BusinessRuleError("Total invoices cannot exceed the work order amount.")
}

/** Said while typing, before the save refuses it (validateInvoiceTotal): the amount is more than the work order has left to invoice. */
export function invoiceAmountProblem(amount: number, leftMinor: number, currency: string): string | null {
  if (!(amount > 0)) return "Enter an amount above 0."
  if (Math.round(amount * 100) <= leftMinor) return null
  return leftMinor > 0
    ? `This is more than what is left to invoice: ${formatMinorAmount(leftMinor, currency)}.`
    : "Nothing is left to invoice: the agreed amount is already invoiced."
}

/** A company with the same name, phone or e-mail exists and the user has not confirmed that this is another one. */
export class DuplicateCompanyError extends BusinessRuleError {
  constructor(readonly names: string[]) {
    super(
      `Not saved yet — possible duplicate company: ${names.map((n) => `“${n}”`).join(", ")} (same name, phone or email). Check that company first. If this is a different company, tick the box below and create again.`,
    )
    this.name = "DuplicateCompanyError"
  }
}

const COMPANY_SUFFIX = "( (pvt|private|ltd|limited|llp|inc|co|company))+$"
/**
 * Company name for duplicate checks: letter case, spacing, punctuation and a legal ending do not make another company
 * ("HARK  TRADERS" = "Hark Traders Pvt. Ltd."). Only ASCII punctuation is dropped, so names in other scripts stay whole.
 * `companyNameKeySql` in companies.ts is the same rule in SQL.
 */
export const COMPANY_NAME_RULE = { drop: "[.,'\"()]", space: "[-/&_[:space:]]+", suffix: COMPANY_SUFFIX }
export function companyNameKey(name: string | null | undefined): string {
  return (name ?? "")
    .toLowerCase()
    .replace(/[.,'"()]/g, "")
    .replace(/[-/&_\s]+/g, " ")
    .trim()
    .replace(new RegExp(COMPANY_SUFFIX), "")
}

export function normaliseContact(value: string | null | undefined) {
  return (
    value
      ?.trim()
      .toLowerCase()
      .replace(/[\s()-]+/g, "") || null
  )
}

/**
 * Outstanding amount of a set of invoices as of `todayDate` (IST): per invoice, its amount minus the allocations from payments
 * dated on or before today and allocated by the end of today (reversals subtract), never below zero; summed. Allocations are
 * grouped by invoice once, so the cost grows with invoices + allocations rather than their product (BD dashboard).
 */
export function outstandingAsOf(
  invoices: readonly { id: string; amountMinor: number }[],
  allocations: readonly {
    allocation: { invoiceId: string; amountMinor: number; allocatedAt: Date | string; reversesAllocationId: string | null }
    payment: { paymentDate: string }
  }[],
  todayDate: string,
): number {
  const cutoff = new Date(`${todayDate}T23:59:59.999+05:30`).getTime()
  const applied = new Map<string, number>()
  for (const x of allocations) {
    if (!(x.payment.paymentDate <= todayDate && new Date(x.allocation.allocatedAt).getTime() <= cutoff)) continue
    applied.set(
      x.allocation.invoiceId,
      (applied.get(x.allocation.invoiceId) ?? 0) +
        (x.allocation.reversesAllocationId ? -x.allocation.amountMinor : x.allocation.amountMinor),
    )
  }
  return invoices.reduce((sum, invoice) => sum + Math.max(invoice.amountMinor - (applied.get(invoice.id) ?? 0), 0), 0)
}
