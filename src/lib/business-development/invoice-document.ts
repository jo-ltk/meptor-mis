/**
 * Builds the printable view of a Business Development invoice (used by the PDF download).
 *
 * Display only: every amount comes from stored records. Invoices hold a single amount; line items live on the
 * work order's quotation. When the invoice bills the whole quotation, the quotation lines (qty, rate, discount,
 * tax) are shown. A staged or partial invoice is shown as one line for the invoiced amount, because splitting
 * the quotation's tax or discount across stages would invent figures that were never agreed.
 * Paid and outstanding amounts are taken as computed by invoiceDetail (net of reversals).
 */
import type * as s from "@/db/schema"
import { DEFAULT_INVOICE_ISSUER, type InvoiceIssuer } from "@/lib/config/defaults"

// BD rows as the service returns them (archive columns omitted; see shared.ts). Kept local so this stays pure.
type BdRow<T> = Omit<T, "archivedAt" | "archivedBy" | "archiveReason">
type Invoice = BdRow<typeof s.bdInvoices.$inferSelect>
type Company = BdRow<typeof s.bdCompanies.$inferSelect>
type WorkOrder = BdRow<typeof s.bdWorkOrders.$inferSelect>
type Quotation = BdRow<typeof s.bdQuotations.$inferSelect>
type QuotationItem = typeof s.bdQuotationItems.$inferSelect
type Allocation = { allocation: typeof s.bdPaymentAllocations.$inferSelect; payment: BdRow<typeof s.bdPayments.$inferSelect> }

export type InvoiceLine = {
  no: number
  description: string
  quantity: string
  unitPriceMinor: number
  discountMinor: number
  taxRateBp: number
  grossMinor: number
}

export type InvoiceDocument = {
  number: string
  /** The theme colour of the organisation, for paper (printBrand). */
  brand: string
  invoiceDate: string
  dueDate: string | null
  status: string
  currency: string
  issuer: InvoiceIssuer
  billTo: { name: string; contact: string | null; address: string | null; phone: string | null; email: string | null }
  references: { workOrder: string; quotation: string | null }
  lines: InvoiceLine[]
  showDiscount: boolean
  showTax: boolean
  subtotalMinor: number
  discountMinor: number
  taxMinor: number
  totalMinor: number
  paidMinor: number
  outstandingMinor: number
  payments: { date: string; reference: string | null; method: string | null; amountMinor: number; reversal: boolean }[]
  /** Set when the invoice bills only part of the work order (staged invoicing). */
  staged: { agreedMinor: number } | null
  amountInWords: string | null
}

export type InvoiceDocumentInput = {
  invoice: Invoice
  company: Company
  work: WorkOrder
  quote: Quotation | null
  items: QuotationItem[]
  allocations: Allocation[]
  allocatedMinor: number
  outstandingMinor: number
  status: string
  issuer?: Partial<InvoiceIssuer> | string | null
  brand: string
}

export function formatQuantity(quantityMilli: number) {
  return (quantityMilli / 1000).toLocaleString("en-IN", { maximumFractionDigits: 3 })
}

/** Stored issuer settings may be partial, double-encoded JSON, or hold non-string values from older saves. */
export function normaliseInvoiceIssuer(raw: unknown): InvoiceIssuer {
  let value: unknown = raw
  if (typeof value === "string") {
    try {
      value = JSON.parse(value)
    } catch {
      value = null
    }
  }
  const src = value && typeof value === "object" ? (value as Record<string, unknown>) : {}
  const out = { ...DEFAULT_INVOICE_ISSUER }
  for (const key of Object.keys(out) as (keyof InvoiceIssuer)[]) {
    const v = src[key]
    if (key === "logoWidth") {
      if (typeof v === "number" && Number.isFinite(v)) out.logoWidth = v
    } else if (typeof v === "string") {
      out[key] = v
    }
  }
  return out
}

export function buildInvoiceDocument(d: InvoiceDocumentInput): InvoiceDocument {
  const { invoice, company, work, quote } = d
  const billsWholeQuote = !!quote && d.items.length > 0 && quote.currency === invoice.currency && quote.amountMinor === invoice.amountMinor
  let lines: InvoiceLine[]
  let subtotalMinor = invoice.amountMinor,
    discountMinor = 0,
    taxMinor = 0
  if (billsWholeQuote) {
    lines = d.items.map((item, i) => ({
      no: i + 1,
      description: item.description,
      quantity: formatQuantity(item.quantityMilli),
      unitPriceMinor: item.unitPriceMinor,
      discountMinor: item.discountMinor,
      taxRateBp: item.taxRateBp,
      grossMinor: item.grossMinor,
    }))
    subtotalMinor = quote.subtotalMinor
    discountMinor = quote.discountMinor
    taxMinor = quote.taxMinor
  } else {
    const scope =
      work.description?.trim() ||
      quote?.description?.trim() ||
      (quote ? `Services as per quotation ${quote.quoteNumber}` : "Services rendered")
    const staged = invoice.amountMinor !== work.agreedAmountMinor
    lines = [
      {
        no: 1,
        description: staged ? `${scope}\nStaged invoice against work order ${work.orderNumber}` : scope,
        quantity: "1",
        unitPriceMinor: invoice.amountMinor,
        discountMinor: 0,
        taxRateBp: 0,
        grossMinor: invoice.amountMinor,
      },
    ]
  }
  return {
    number: invoice.invoiceNumber,
    brand: d.brand,
    invoiceDate: invoice.invoiceDate,
    dueDate: invoice.dueDate,
    status: d.status,
    currency: invoice.currency,
    issuer: normaliseInvoiceIssuer(d.issuer),
    billTo: { name: company.name, contact: company.contact, address: company.address, phone: company.phone, email: company.email },
    references: { workOrder: work.orderNumber, quotation: quote?.quoteNumber ?? null },
    lines,
    showDiscount: lines.some((l) => l.discountMinor > 0),
    showTax: lines.some((l) => l.taxRateBp > 0),
    subtotalMinor,
    discountMinor,
    taxMinor,
    totalMinor: invoice.amountMinor,
    paidMinor: d.allocatedMinor,
    outstandingMinor: d.outstandingMinor,
    payments: d.allocations.map(({ allocation, payment }) => ({
      date: payment.paymentDate,
      reference: payment.reference,
      method: payment.method,
      amountMinor: allocation.amountMinor,
      reversal: !!allocation.reversesAllocationId,
    })),
    staged: invoice.amountMinor !== work.agreedAmountMinor ? { agreedMinor: work.agreedAmountMinor } : null,
    amountInWords: invoice.currency === "INR" ? rupeesInWords(invoice.amountMinor) : null,
  }
}

const ONES = [
  "",
  "One",
  "Two",
  "Three",
  "Four",
  "Five",
  "Six",
  "Seven",
  "Eight",
  "Nine",
  "Ten",
  "Eleven",
  "Twelve",
  "Thirteen",
  "Fourteen",
  "Fifteen",
  "Sixteen",
  "Seventeen",
  "Eighteen",
  "Nineteen",
]
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"]

function belowHundred(n: number) {
  return n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ""}`
}

function belowThousand(n: number) {
  const h = Math.floor(n / 100),
    r = n % 100
  return [h ? `${ONES[h]} Hundred` : "", r ? belowHundred(r) : ""].filter(Boolean).join(" ")
}

/** Indian numbering (thousand, lakh, crore). 0 → "Zero". */
export function indianNumberInWords(n: number): string {
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError("Expected a non-negative whole number.")
  if (n === 0) return "Zero"
  const crore = Math.floor(n / 10_000_000),
    rest = n % 10_000_000
  const parts = [
    crore ? `${indianNumberInWords(crore)} Crore` : "",
    Math.floor(rest / 100_000) ? `${belowHundred(Math.floor(rest / 100_000))} Lakh` : "",
    Math.floor((rest % 100_000) / 1000) ? `${belowHundred(Math.floor((rest % 100_000) / 1000))} Thousand` : "",
    rest % 1000 ? belowThousand(rest % 1000) : "",
  ]
  return parts.filter(Boolean).join(" ")
}

/** e.g. 11800050 → "Indian Rupees One Lakh Eighteen Thousand and Fifty Paise Only". */
export function rupeesInWords(amountMinor: number) {
  const rupees = Math.floor(amountMinor / 100),
    paise = amountMinor % 100
  return `Indian Rupees ${indianNumberInWords(rupees)}${paise ? ` and ${belowHundred(paise)} Paise` : ""} Only`
}
