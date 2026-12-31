/**
 * The only colours a customer's choice does not change: white paper, what Paid / Partly paid / Overdue mean, and Meptor's own
 * e-mail and public site. A customer's documents take everything else from their colour (pdfTheme in invoice-pdf.tsx).
 */
export const PAPER = "#ffffff"

/** Under the sheet when a document is shown on screen. */
export const PAPER_SHADOW = "0 1px 3px rgba(0,0,0,.12), 0 8px 24px rgba(0,0,0,.06)"

export const PDF_COLOURS = {
  // The greys a document's own colour is mixed into.
  textBase: "#262626",
  mutedBase: "#666666",
  faintBase: "#919191",
  danger: "#9F2D2D",
  paidBg: "#E3F3EA",
  paid: "#1D7A4C",
  partBg: "#FDF3E1",
  part: "#8A5A00",
  overdueBg: "#FBE9E9",
}

export const EMAIL_COLOURS = {
  page: "#f3f5f2",
  text: "#10221a",
  muted: "#52615a",
  line: "#dce4de",
  banner: "#12241d",
  onBanner: "#f1f0ea",
  highlight: "#ddee6b",
}

/** The browser bar on the public site (--mist-200). */
export const MARKETING_THEME_COLOUR = "#d9dcec"
