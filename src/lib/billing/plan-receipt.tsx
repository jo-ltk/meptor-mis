import { Document, Page, renderToBuffer } from "@react-pdf/renderer"
import type { planPayments } from "@/db/schema"
import { DEFAULT_COLOURS } from "@/lib/branding/model"
import { pdfStyle, pdfTheme, registerFonts, T, TotalRow, V } from "@/lib/business-development/invoice-pdf"
import { formatMinorAmount } from "@/lib/business-development/rules"
import { formatDate } from "@/lib/dates"

/** A receipt, not a tax invoice. TODO before live money: seller address, GSTIN, HSN/SAC code, GST split and a running number. */
export async function renderPlanReceipt(p: typeof planPayments.$inferSelect, customer: string): Promise<Buffer> {
  // A receipt from Meptor, so it is in Meptor's colour.
  const { st } = pdfTheme(DEFAULT_COLOURS.primary)
  registerFonts()
  const money = (minor: number) => formatMinorAmount(minor, p.currency)
  const rows: [string, string][] = [
    ["Receipt no.", p.id.slice(0, 8).toUpperCase()],
    ["Paid on", formatDate(p.paidAt)],
    ["Paid by", customer],
    ["Plan", p.planName],
    ["From", formatDate(p.periodStart)],
    ["Until", formatDate(p.periodEnd)],
    ["Razorpay payment", p.providerPaymentId ?? "—"],
    ["Amount paid", money(p.amountMinor)],
    ...(p.refundedMinor ? ([["Money returned", money(p.refundedMinor)]] as [string, string][]) : []),
  ]
  return renderToBuffer(
    <Document title="Payment receipt" author="Meptor" language="en-IN">
      <Page size="A5" style={pdfStyle(st.page)}>
        <T pdf style={st.issuerName}>
          Meptor MIS
        </T>
        <T pdf>Payment receipt</T>
        <V pdf style={st.rule} />
        {rows.map(([label, value]) => (
          <TotalRow brand={DEFAULT_COLOURS.primary} key={label} label={label} value={value} pdf />
        ))}
        <V pdf style={st.rule} />
        <T pdf style={st.small}>
          Test payment. No real money was taken. This is not a GST tax invoice.
        </T>
      </Page>
    </Document>,
  )
}
