/**
 * Business Development invoice layout, rendered two ways from one component tree (the `pdfMode` approach of
 * tuanpham-dev/react-invoice-generator): as an A4 PDF via @react-pdf/renderer for download, and as HTML for the
 * live preview on the invoice page, so the preview can never drift from the PDF.
 * Visual structure follows maaslalani/invoice (logo + sender → title/number/date → bill to → items → totals → footer).
 * Long item lists break across pages: rows never split, the table header repeats on every page the table spans,
 * and the totals/payment blocks stay together. Inter (SIL OFL, assets/fonts/inter) is embedded because the
 * standard PDF fonts have no ₹ glyph. Amounts are integer minor units formatted with en-IN grouping.
 */
import path from "node:path"
import type { ComponentProps, CSSProperties, ReactNode } from "react"
import { Document, Font, Image as PdfImage, Page, Text as PdfText, View as PdfView, renderToBuffer } from "@react-pdf/renderer"
import { ensureContrast, mix, WHITE } from "@/lib/branding/colour"
import { SOFT } from "@/lib/branding/model"
import { formatDate } from "@/lib/dates"
import { formatMinorAmount } from "./rules"
import type { InvoiceIssuer } from "@/lib/config/defaults"
import type { InvoiceDocument } from "./invoice-document"
import { PAPER, PAPER_SHADOW, PDF_COLOURS } from "@/lib/fixed-colours"

// ───────────────────────────── dual-mode primitives (PDF or HTML)
type Style = Record<string, string | number | undefined>
type Styles = Style | (Style | false | null | undefined)[]
type Base = { pdf: boolean; style?: Styles; children?: ReactNode }

const UNITLESS = new Set(["lineHeight", "fontWeight", "flexGrow", "flexShrink", "opacity", "zIndex"])
const flat = (s?: Styles): Style => (Array.isArray(s) ? Object.assign({}, ...s.filter(Boolean)) : (s ?? {}))
/** The style objects above are plain CSS-like records; react-pdf's Style type is narrower (literal unions), so cast at the boundary. */
type PdfStyle = NonNullable<ComponentProps<typeof PdfView>["style"]>
export const pdfStyle = (s?: Styles) => flat(s) as PdfStyle
/** react-pdf styles use points; CSS understands `pt`, so the HTML preview is 1:1 with the A4 page. */
function css(s?: Styles, base: CSSProperties = {}): CSSProperties {
  const out: Record<string, string | number> = { ...base }
  for (const [k, v] of Object.entries(flat(s))) {
    if (v === undefined) continue
    out[k] = typeof v === "number" && !UNITLESS.has(k) ? `${v}pt` : v
  }
  return out as CSSProperties
}

export function V({ pdf, style, children, fixed, wrap }: Base & { fixed?: boolean; wrap?: boolean }) {
  // Pass fixed/wrap only when set: react-pdf checks `'fixed' in props`, so `fixed={undefined}` would make every block
  // count as fixed and never move to the next page (rows and totals would split across pages).
  if (pdf)
    return (
      <PdfView style={pdfStyle(style)} {...(fixed !== undefined && { fixed })} {...(wrap !== undefined && { wrap })}>
        {children}
      </PdfView>
    )
  return (
    <div style={css(style, { display: "flex", flexDirection: "column", flexShrink: 0, minWidth: 0, boxSizing: "border-box" })}>
      {children}
    </div>
  )
}

export function T({ pdf, style, children }: Base) {
  if (pdf) return <PdfText style={pdfStyle(style)}>{children}</PdfText>
  return <div style={css(style, { whiteSpace: "pre-wrap", overflowWrap: "anywhere" })}>{children}</div>
}

function Img({ pdf, src, width }: { pdf: boolean; src: string; width: number }) {
  const style = { width, maxHeight: 64, objectFit: "contain" as const, marginBottom: 8 }
  if (pdf) return <PdfImage src={src} style={style} />
  // eslint-disable-next-line @next/next/no-img-element -- data-URL logo, same image the PDF embeds
  return <img src={src} alt="Company logo" style={css(style)} />
}

// ───────────────────────────── styles
export const PAD_X = 44

/** The colours and styles of one document. `brand` is the organisation's colour for paper (printBrand). */
export function pdfTheme(brand: string) {
  const C = {
    ...PDF_COLOURS,
    text: mix(PDF_COLOURS.textBase, brand, 0.2),
    muted: ensureContrast(mix(PDF_COLOURS.mutedBase, brand, 0.2), WHITE, 4.5),
    faint: mix(PDF_COLOURS.faintBase, brand, 0.15),
    rule: mix(WHITE, brand, 0.12),
    rowAlt: mix(WHITE, brand, 0.025),
    statusBg: mix(WHITE, brand, 0.08),
  }
  const st = {
    page: {
      fontFamily: "Inter",
      fontSize: 9,
      color: C.text,
      paddingTop: 40,
      paddingBottom: 70,
      paddingLeft: PAD_X,
      paddingRight: PAD_X,
      lineHeight: 1.4,
      backgroundColor: PAPER,
    },
    header: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" },
    issuerName: { fontSize: 14, fontWeight: 700, marginBottom: 3, lineHeight: 1.25 },
    small: { fontSize: 8.5, color: C.muted },
    title: { fontSize: 24, fontWeight: 700, letterSpacing: 2.5, textAlign: "right", color: C.text, lineHeight: 1.2 },
    titleMeta: { fontSize: 10, color: C.muted, textAlign: "right", marginTop: 6 },
    status: {
      alignSelf: "flex-end",
      marginTop: 8,
      paddingTop: 2,
      paddingBottom: 2,
      paddingLeft: 8,
      paddingRight: 8,
      borderRadius: 8,
      fontSize: 8,
      fontWeight: 600,
    },
    rule: { borderBottomWidth: 1, borderBottomColor: C.rule, borderBottomStyle: "solid", marginTop: 18, marginBottom: 18 },
    label: { fontSize: 7.5, fontWeight: 600, color: C.faint, letterSpacing: 1, textTransform: "uppercase", marginBottom: 5 },
    parties: { flexDirection: "row", justifyContent: "space-between", marginBottom: 22 },
    billName: { fontSize: 12, fontWeight: 600, marginBottom: 3, lineHeight: 1.25 },
    metaRow: { flexDirection: "row", justifyContent: "space-between", marginBottom: 3 },
    metaKey: { color: C.muted, width: 80 },
    metaVal: { fontWeight: 600, textAlign: "right", flexGrow: 1 },
    tableHead: {
      flexDirection: "row",
      borderRadius: 3,
      paddingTop: 6,
      paddingBottom: 6,
      paddingLeft: 6,
      paddingRight: 6,
      fontSize: 7.5,
      fontWeight: 600,
      color: PAPER,
      letterSpacing: 0.6,
      textTransform: "uppercase",
    },
    row: {
      flexDirection: "row",
      paddingTop: 7,
      paddingBottom: 7,
      paddingLeft: 6,
      paddingRight: 6,
      borderBottomWidth: 0.75,
      borderBottomColor: C.rule,
      borderBottomStyle: "solid",
    },
    rowAlt: { backgroundColor: C.rowAlt },
    cNo: { width: 22 },
    cDesc: { flexGrow: 1, flexShrink: 1, flexBasis: 0, paddingRight: 8 },
    cQty: { width: 44, textAlign: "right" },
    cRate: { width: 78, textAlign: "right" },
    cDisc: { width: 64, textAlign: "right" },
    cTax: { width: 40, textAlign: "right" },
    cAmt: { width: 84, textAlign: "right" },
    summary: { flexDirection: "row", justifyContent: "space-between", marginTop: 14 },
    words: { width: "52%", paddingRight: 12 },
    totals: { width: "44%" },
    totalRow: { flexDirection: "row", justifyContent: "space-between", paddingTop: 3.5, paddingBottom: 3.5 },
    grandRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      paddingTop: 6,
      paddingBottom: 6,
      marginTop: 3,
      borderTopWidth: 1,
      borderTopColor: C.text,
      borderTopStyle: "solid",
      fontSize: 11,
      fontWeight: 700,
    },
    dueBox: {
      flexDirection: "row",
      justifyContent: "space-between",
      marginTop: 6,
      paddingTop: 7,
      paddingBottom: 7,
      paddingLeft: 8,
      paddingRight: 8,
      borderRadius: 3,
      fontSize: 10.5,
      fontWeight: 700,
    },
    section: { marginTop: 16 },
    infoGrid: { flexDirection: "row", flexWrap: "wrap" },
    infoItem: { width: "50%", flexDirection: "row", marginBottom: 3 },
    infoKey: { width: 92, color: C.muted },
    footer: {
      flexDirection: "row",
      justifyContent: "space-between",
      borderTopWidth: 0.75,
      borderTopColor: C.rule,
      borderTopStyle: "solid",
      paddingTop: 8,
      fontSize: 7.5,
      color: C.faint,
    },
  } satisfies Record<string, Style>
  return { C, st }
}

const STATUS_COLORS: Record<string, { bg: string; fg: string }> = {
  Paid: { bg: PDF_COLOURS.paidBg, fg: PDF_COLOURS.paid },
  "Partially paid": { bg: PDF_COLOURS.partBg, fg: PDF_COLOURS.part },
  Overdue: { bg: PDF_COLOURS.overdueBg, fg: PDF_COLOURS.danger },
}

export const lines = (text: string | null | undefined) => (text?.trim() ? text.trim().split(/\r?\n/) : [])

// ───────────────────────────── pieces shared with the quotation PDF (quotation-pdf.tsx)
export type PdfIssuer = Pick<InvoiceIssuer, "logo" | "logoWidth" | "name" | "address" | "phone" | "email" | "website" | "gstin"> & {
  pan?: string
}

export function IssuerBlock({ iss, brand, pdf }: { iss: PdfIssuer; brand: string; pdf: boolean }) {
  const { st } = pdfTheme(brand)
  const contact = [iss.phone, iss.email, iss.website].filter((v) => v?.trim()).join("  ·  ")
  const taxIds = [iss.gstin && `GSTIN ${iss.gstin}`, iss.pan && `PAN ${iss.pan}`].filter(Boolean).join("  ·  ")
  return (
    <V pdf={pdf} style={{ width: "55%" }}>
      {iss.logo ? <Img pdf={pdf} src={iss.logo} width={iss.logoWidth || 120} /> : null}
      <T pdf={pdf} style={[st.issuerName, { color: brand }]}>
        {iss.name}
      </T>
      {lines(iss.address).map((l, i) => (
        <T pdf={pdf} key={i} style={st.small}>
          {l}
        </T>
      ))}
      {contact ? (
        <T pdf={pdf} style={st.small}>
          {contact}
        </T>
      ) : null}
      {taxIds ? (
        <T pdf={pdf} style={[st.small, { marginTop: 2 }]}>
          {taxIds}
        </T>
      ) : null}
    </V>
  )
}

export function PartyBlock({ label, party, brand, pdf }: { label: string; party: InvoiceDocument["billTo"]; brand: string; pdf: boolean }) {
  const { C, st } = pdfTheme(brand)
  return (
    <V pdf={pdf} style={{ width: "52%" }}>
      <T pdf={pdf} style={st.label}>
        {label}
      </T>
      <T pdf={pdf} style={st.billName}>
        {party.name}
      </T>
      {party.contact ? <T pdf={pdf}>{`Attn: ${party.contact}`}</T> : null}
      {lines(party.address).map((l, i) => (
        <T pdf={pdf} key={i} style={{ color: C.muted }}>
          {l}
        </T>
      ))}
      {party.phone ? (
        <T pdf={pdf} style={{ color: C.muted }}>
          {party.phone}
        </T>
      ) : null}
      {party.email ? (
        <T pdf={pdf} style={{ color: C.muted }}>
          {party.email}
        </T>
      ) : null}
    </V>
  )
}

export function DetailsBlock({
  label,
  rows,
  brand,
  pdf,
}: {
  label: string
  rows: (readonly [string, string | null])[]
  brand: string
  pdf: boolean
}) {
  const { st } = pdfTheme(brand)
  return (
    <V pdf={pdf} style={{ width: "40%" }}>
      <T pdf={pdf} style={st.label}>
        {label}
      </T>
      {rows.map(([k, v]) =>
        v ? (
          <V pdf={pdf} key={k} style={st.metaRow}>
            <T pdf={pdf} style={st.metaKey}>
              {k}
            </T>
            <T pdf={pdf} style={st.metaVal}>
              {v}
            </T>
          </V>
        ) : null,
      )}
    </V>
  )
}

export function ItemsTable({
  lines: items,
  showDiscount,
  showTax,
  currency,
  brand,
  pdf,
}: Pick<InvoiceDocument, "brand" | "lines" | "showDiscount" | "showTax" | "currency"> & { pdf: boolean }) {
  const { C, st } = pdfTheme(brand)
  const m = (minor: number) => formatMinorAmount(minor, currency)
  const head = (
    <V pdf={pdf} style={[st.tableHead, { backgroundColor: brand }]} fixed>
      <T pdf={pdf} style={st.cNo}>
        #
      </T>
      <T pdf={pdf} style={st.cDesc}>
        Item
      </T>
      <T pdf={pdf} style={st.cQty}>
        Qty
      </T>
      <T pdf={pdf} style={st.cRate}>
        Rate
      </T>
      {showDiscount ? (
        <T pdf={pdf} style={st.cDisc}>
          Discount
        </T>
      ) : null}
      {showTax ? (
        <T pdf={pdf} style={st.cTax}>
          Tax
        </T>
      ) : null}
      <T pdf={pdf} style={st.cAmt}>
        Amount
      </T>
    </V>
  )
  return (
    <>
      {/* Header and rows are direct page children: react-pdf 4.9 cannot split a container whose child is `fixed`
          (everything is forced onto page 1). A page-level `fixed` header repeats at the top of every following page. */}
      {head}
      {items.map((l, idx) => (
        <V pdf={pdf} key={l.no} style={[st.row, idx % 2 === 1 && st.rowAlt]} wrap={false}>
          <T pdf={pdf} style={[st.cNo, { color: C.faint }]}>
            {String(l.no)}
          </T>
          {/* One Text (with a nested Text for the note line): react-pdf ignores wrap={false} on a row that holds nested Views. */}
          <T pdf={pdf} style={st.cDesc}>
            {l.description.split(/\r?\n/)[0]}
            {/\r?\n/.test(l.description) ? (
              <T
                pdf={pdf}
                style={{ color: C.muted, fontSize: 8 }}
              >{`${pdf ? "\n" : ""}${l.description.split(/\r?\n/).slice(1).join(" ")}`}</T>
            ) : null}
          </T>
          <T pdf={pdf} style={st.cQty}>
            {l.quantity}
          </T>
          <T pdf={pdf} style={st.cRate}>
            {m(l.unitPriceMinor)}
          </T>
          {showDiscount ? (
            <T pdf={pdf} style={st.cDisc}>
              {l.discountMinor ? `− ${m(l.discountMinor)}` : "—"}
            </T>
          ) : null}
          {showTax ? (
            <T pdf={pdf} style={st.cTax}>
              {l.taxRateBp ? `${(l.taxRateBp / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}%` : "—"}
            </T>
          ) : null}
          <T pdf={pdf} style={st.cAmt}>
            {m(l.grossMinor)}
          </T>
        </V>
      ))}
    </>
  )
}

export function TotalRow({ label, value, brand, pdf }: { label: string; value: string; brand: string; pdf: boolean }) {
  const { C, st } = pdfTheme(brand)
  return (
    <V pdf={pdf} style={st.totalRow}>
      <T pdf={pdf} style={{ color: C.muted }}>
        {label}
      </T>
      <T pdf={pdf}>{value}</T>
    </V>
  )
}

// ───────────────────────────── layout
function InvoiceBody({ doc, pdf }: { doc: InvoiceDocument; pdf: boolean }) {
  const { C, st } = pdfTheme(doc.brand)
  const m = (minor: number) => formatMinorAmount(minor, doc.currency)
  const iss = doc.issuer
  const status = STATUS_COLORS[doc.status] ?? { bg: C.statusBg, fg: C.muted }
  const hasBank = [iss.bankName, iss.accountName, iss.accountNumber, iss.ifsc, iss.branch, iss.upiId].some((v) => v?.trim())
  const info = (k: string, v: string) =>
    v?.trim() ? (
      <V pdf={pdf} key={k} style={st.infoItem}>
        <T pdf={pdf} style={st.infoKey}>
          {k}
        </T>
        <T pdf={pdf} style={{ flexShrink: 1, fontWeight: 600 }}>
          {v.trim()}
        </T>
      </V>
    ) : null
  const total = (label: string, value: string) => <TotalRow label={label} value={value} brand={doc.brand} pdf={pdf} />
  return (
    <>
      <V pdf={pdf} style={st.header}>
        <IssuerBlock iss={iss} brand={doc.brand} pdf={pdf} />
        <V pdf={pdf} style={{ width: "40%" }}>
          <T pdf={pdf} style={st.title}>
            INVOICE
          </T>
          <T pdf={pdf} style={st.titleMeta}>{`# ${doc.number}  ·  ${formatDate(doc.invoiceDate)}`}</T>
          <T pdf={pdf} style={[st.status, { backgroundColor: status.bg, color: status.fg }]}>
            {doc.status}
          </T>
        </V>
      </V>

      <V pdf={pdf} style={st.rule} />

      <V pdf={pdf} style={st.parties}>
        <PartyBlock label="Bill to" party={doc.billTo} brand={doc.brand} pdf={pdf} />
        <DetailsBlock
          label="Invoice details"
          brand={doc.brand}
          rows={[
            ["Invoice no.", doc.number],
            ["Invoice date", formatDate(doc.invoiceDate)],
            ["Due date", doc.dueDate ? formatDate(doc.dueDate) : "On receipt"],
            ["Work order", doc.references.workOrder],
            ["Quotation", doc.references.quotation],
          ]}
          pdf={pdf}
        />
      </V>

      <ItemsTable
        lines={doc.lines}
        showDiscount={doc.showDiscount}
        showTax={doc.showTax}
        currency={doc.currency}
        brand={doc.brand}
        pdf={pdf}
      />

      <V pdf={pdf} style={st.summary} wrap={false}>
        <V pdf={pdf} style={st.words}>
          {doc.amountInWords ? (
            <>
              <T pdf={pdf} style={st.label}>
                Amount in words
              </T>
              <T pdf={pdf} style={{ fontWeight: 600 }}>
                {doc.amountInWords}
              </T>
            </>
          ) : null}
          {doc.staged ? (
            <T
              pdf={pdf}
              style={[st.small, { marginTop: doc.amountInWords ? 8 : 0 }]}
            >{`Staged billing: this invoice covers part of work order ${doc.references.workOrder} (agreed value ${m(doc.staged.agreedMinor)}).`}</T>
          ) : null}
        </V>
        <V pdf={pdf} style={st.totals}>
          {total("Subtotal", m(doc.subtotalMinor))}
          {doc.discountMinor ? total("Less discount", `− ${m(doc.discountMinor)}`) : null}
          {doc.taxMinor ? total("Tax", m(doc.taxMinor)) : null}
          <V pdf={pdf} style={st.grandRow}>
            <T pdf={pdf}>Total</T>
            <T pdf={pdf}>{m(doc.totalMinor)}</T>
          </V>
          {total("Amount paid", doc.paidMinor ? `− ${m(doc.paidMinor)}` : m(0))}
          <V pdf={pdf} style={[st.dueBox, { color: doc.brand, backgroundColor: mix(doc.brand, WHITE, SOFT.accent) }]}>
            <T pdf={pdf}>Balance due</T>
            <T pdf={pdf}>{m(doc.outstandingMinor)}</T>
          </V>
        </V>
      </V>

      {doc.payments.length ? (
        <V pdf={pdf} style={st.section} wrap={false}>
          <T pdf={pdf} style={st.label}>
            Payments received
          </T>
          {doc.payments.map((p, i) => (
            <V
              pdf={pdf}
              key={i}
              style={[st.metaRow, { borderBottomWidth: 0.5, borderBottomColor: C.rule, borderBottomStyle: "solid", paddingBottom: 3 }]}
            >
              <T pdf={pdf} style={{ width: 80 }}>
                {formatDate(p.date)}
              </T>
              <T pdf={pdf} style={{ flexGrow: 1, flexShrink: 1, color: C.muted }}>
                {[p.reversal ? "Reversal" : p.method, p.reference].filter(Boolean).join(" · ") || "Payment"}
              </T>
              <T
                pdf={pdf}
                style={{ width: 100, textAlign: "right", color: p.reversal ? C.danger : C.text }}
              >{`${p.reversal ? "− " : "+ "}${m(p.amountMinor)}`}</T>
            </V>
          ))}
        </V>
      ) : null}

      {hasBank || iss.paymentTerms.trim() ? (
        <V pdf={pdf} style={st.section} wrap={false}>
          <T pdf={pdf} style={st.label}>
            Payment information
          </T>
          {hasBank ? (
            <V pdf={pdf} style={st.infoGrid}>
              {info("Bank", iss.bankName)}
              {info("Account name", iss.accountName)}
              {info("Account number", iss.accountNumber)}
              {info("IFSC", iss.ifsc)}
              {info("Branch", iss.branch)}
              {info("UPI", iss.upiId)}
            </V>
          ) : null}
          {lines(iss.paymentTerms).map((l, i) => (
            <T pdf={pdf} key={i} style={[st.small, { marginTop: i ? 0 : 4 }]}>
              {l}
            </T>
          ))}
          <T pdf={pdf} style={[st.small, { marginTop: 2 }]}>{`Please quote invoice number ${doc.number} with your payment.`}</T>
        </V>
      ) : null}

      {iss.notes.trim() ? (
        <V pdf={pdf} style={st.section} wrap={false}>
          <T pdf={pdf} style={st.label}>
            Notes
          </T>
          {lines(iss.notes).map((l, i) => (
            <T pdf={pdf} key={i} style={st.small}>
              {l}
            </T>
          ))}
        </V>
      ) : null}
    </>
  )
}

const footerText = (doc: InvoiceDocument) => `${doc.issuer.name}  ·  Invoice ${doc.number}  ·  Computer-generated invoice`

export function InvoicePdf({ doc }: { doc: InvoiceDocument }) {
  const { st } = pdfTheme(doc.brand)
  return (
    <Document
      title={`Invoice ${doc.number}`}
      author={doc.issuer.name}
      subject={`Invoice ${doc.number} for ${doc.billTo.name}`}
      creator="Meptor MIS"
      producer="Meptor MIS"
      language="en-IN"
    >
      <Page size="A4" style={st.page}>
        {/* Static footer. No "Page X of Y": in react-pdf 4.9 a `render` text in the fixed footer stops it being drawn. */}
        <PdfView fixed style={pdfStyle([st.footer, { position: "absolute", left: PAD_X, right: PAD_X, bottom: 28 }])}>
          <PdfText>{footerText(doc)}</PdfText>
        </PdfView>
        <InvoiceBody doc={doc} pdf />
      </Page>
    </Document>
  )
}

/** HTML preview of the same layout, drawn on an A4-width sheet (scrolls sideways on narrow screens). */
export function InvoicePreview({ doc }: { doc: InvoiceDocument }) {
  const { st } = pdfTheme(doc.brand)
  return (
    <div style={{ overflowX: "auto" }}>
      <div
        data-testid="invoice-preview"
        style={{
          ...css(st.page),
          fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif",
          width: "595pt",
          minHeight: "842pt",
          margin: "0 auto",
          display: "flex",
          flexDirection: "column",
          boxShadow: PAPER_SHADOW,
          borderRadius: 4,
          paddingBottom: "28pt",
        }}
      >
        <InvoiceBody doc={doc} pdf={false} />
        <div style={{ ...css(st.footer), display: "flex", marginTop: "auto", paddingTop: "8pt" }}>
          <span>{footerText(doc)}</span>
          <span>Page 1</span>
        </div>
      </div>
    </div>
  )
}

// ───────────────────────────── server rendering
const FONT_DIR = path.join(process.cwd(), "assets", "fonts", "inter")
let fontsRegistered = false
export function registerFonts() {
  if (fontsRegistered) return
  Font.register({
    family: "Inter",
    fonts: [
      { src: path.join(FONT_DIR, "Inter-Regular.ttf"), fontWeight: 400 },
      { src: path.join(FONT_DIR, "Inter-SemiBold.ttf"), fontWeight: 600 },
      { src: path.join(FONT_DIR, "Inter-Bold.ttf"), fontWeight: 700 },
    ],
  })
  Font.registerHyphenationCallback((word) => [word]) // never hyphenate names, numbers or references
  fontsRegistered = true
}

export async function renderInvoicePdf(doc: InvoiceDocument): Promise<Buffer> {
  registerFonts()
  return renderToBuffer(<InvoicePdf doc={doc} />)
}

export function invoicePdfFilename(number: string) {
  return `Invoice ${number.replace(/[^\w.\- ()]/g, "_")}.pdf`
}
