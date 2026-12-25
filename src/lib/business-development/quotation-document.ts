/** Builds the printable view of a quotation (used by the PDF download). Kept apart from quotation-pdf.tsx so the service does not load the PDF renderer. */
import type * as s from "@/db/schema"
import { formatQuantity, normaliseInvoiceIssuer, type InvoiceDocument } from "./invoice-document"
import type { PdfIssuer } from "./invoice-pdf"

export type QuotationDocument = Pick<
  InvoiceDocument,
  "number" | "brand" | "currency" | "lines" | "showDiscount" | "showTax" | "subtotalMinor" | "discountMinor" | "taxMinor" | "totalMinor"
> & {
  quoteDate: string
  validUntil: string | null
  issuer: PdfIssuer
  client: InvoiceDocument["billTo"]
  scope: string | null
}

type Row<T> = Omit<T, "archivedAt" | "archivedBy" | "archiveReason">

export function buildQuotationDocument(d: {
  quote: Row<typeof s.bdQuotations.$inferSelect>
  company: Row<typeof s.bdCompanies.$inferSelect>
  items: (typeof s.bdQuotationItems.$inferSelect)[]
  issuer: unknown
  brand: string
}): QuotationDocument {
  const { quote, company } = d
  const scope = quote.description?.trim() || null
  const itemised = d.items.length > 0
  // Before itemised quotations only one amount was stored: show it as one line.
  const rows = itemised
    ? d.items.map((item, i) => ({
        no: i + 1,
        description: item.description,
        quantity: formatQuantity(item.quantityMilli),
        unitPriceMinor: item.unitPriceMinor,
        discountMinor: item.discountMinor,
        taxRateBp: item.taxRateBp,
        grossMinor: item.grossMinor,
      }))
    : [
        {
          no: 1,
          description: scope ? "Services as described below" : "Services",
          quantity: "1",
          unitPriceMinor: quote.amountMinor,
          discountMinor: 0,
          taxRateBp: 0,
          grossMinor: quote.amountMinor,
        },
      ]
  const { logo, logoWidth, name, address, phone, email, website, gstin } = normaliseInvoiceIssuer(d.issuer)
  return {
    number: quote.quoteNumber,
    brand: d.brand,
    quoteDate: quote.quoteDate,
    validUntil: quote.validUntil,
    currency: quote.currency,
    issuer: { logo, logoWidth, name, address, phone, email, website, gstin },
    client: { name: company.name, contact: company.contact, address: company.address, phone: company.phone, email: company.email },
    lines: rows,
    showDiscount: rows.some((l) => l.discountMinor > 0),
    showTax: rows.some((l) => l.taxRateBp > 0),
    subtotalMinor: itemised ? quote.subtotalMinor : quote.amountMinor,
    discountMinor: itemised ? quote.discountMinor : 0,
    taxMinor: itemised ? quote.taxMinor : 0,
    totalMinor: quote.amountMinor,
    scope,
  }
}
