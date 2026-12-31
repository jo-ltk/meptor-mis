/**
 * Quotation PDF for the client. Same look as the invoice (its pieces come from invoice-pdf.tsx), without anything about
 * paying: no bank details, no amount due. Display only: every amount comes from the stored quotation.
 */
import { Document, Page, Text as PdfText, View as PdfView, renderToBuffer } from "@react-pdf/renderer"
import { formatDate } from "@/lib/dates"
import {
  pdfTheme,
  DetailsBlock,
  IssuerBlock,
  ItemsTable,
  PAD_X,
  PartyBlock,
  T,
  TotalRow,
  V,
  lines,
  pdfStyle,
  registerFonts,
} from "./invoice-pdf"
import type { QuotationDocument } from "./quotation-document"
import { formatMinorAmount } from "./rules"

function QuotationPdf({ doc }: { doc: QuotationDocument }) {
  const { C, st } = pdfTheme(doc.brand)
  const m = (minor: number) => formatMinorAmount(minor, doc.currency)
  return (
    <Document
      title={`Quotation ${doc.number}`}
      author={doc.issuer.name}
      subject={`Quotation ${doc.number} for ${doc.client.name}`}
      creator="Meptor MIS"
      producer="Meptor MIS"
      language="en-IN"
    >
      <Page size="A4" style={st.page}>
        <PdfView fixed style={pdfStyle([st.footer, { position: "absolute", left: PAD_X, right: PAD_X, bottom: 28 }])}>
          <PdfText>{`${doc.issuer.name}  ·  Quotation ${doc.number}  ·  Computer-generated quotation`}</PdfText>
        </PdfView>
        <V pdf style={st.header}>
          <IssuerBlock iss={doc.issuer} brand={doc.brand} pdf />
          <V pdf style={{ width: "40%" }}>
            <T pdf style={st.title}>
              QUOTATION
            </T>
            <T pdf style={st.titleMeta}>{`# ${doc.number}  ·  ${formatDate(doc.quoteDate)}`}</T>
          </V>
        </V>
        <V pdf style={st.rule} />
        <V pdf style={st.parties}>
          <PartyBlock brand={doc.brand} label="Prepared for" party={doc.client} pdf />
          <DetailsBlock
            brand={doc.brand}
            label="Quotation details"
            rows={[
              ["Quotation no.", doc.number],
              ["Date", formatDate(doc.quoteDate)],
              ["Valid until", doc.validUntil && formatDate(doc.validUntil)],
            ]}
            pdf
          />
        </V>
        <ItemsTable lines={doc.lines} showDiscount={doc.showDiscount} showTax={doc.showTax} currency={doc.currency} brand={doc.brand} pdf />
        <V pdf style={[st.summary, { justifyContent: "flex-end" }]} wrap={false}>
          <V pdf style={st.totals}>
            <TotalRow brand={doc.brand} label="Subtotal" value={m(doc.subtotalMinor)} pdf />
            {doc.discountMinor ? <TotalRow brand={doc.brand} label="Less discount" value={`− ${m(doc.discountMinor)}`} pdf /> : null}
            {doc.taxMinor ? <TotalRow brand={doc.brand} label="Tax" value={m(doc.taxMinor)} pdf /> : null}
            <V pdf style={st.grandRow}>
              <T pdf>Total</T>
              <T pdf>{m(doc.totalMinor)}</T>
            </V>
          </V>
        </V>
        {doc.scope ? (
          <V pdf style={st.section}>
            <T pdf style={st.label}>
              Scope and terms
            </T>
            {lines(doc.scope).map((l, i) => (
              <T pdf key={i} style={{ color: C.text }}>
                {l || " "}
              </T>
            ))}
          </V>
        ) : null}
      </Page>
    </Document>
  )
}

export async function renderQuotationPdf(doc: QuotationDocument): Promise<Buffer> {
  registerFonts()
  return renderToBuffer(<QuotationPdf doc={doc} />)
}

export function quotationPdfFilename(number: string) {
  return `Quotation ${number.replace(/[^\w.\- ()]/g, "_")}.pdf`
}
