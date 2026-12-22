/**
 * Business Development money for MIS reporting, per currency (currencies are never combined).
 * Pure so the period rules are unit-tested without a database; reports.ts scopes the rows
 * (organisation, employee assignment) before calling this.
 *
 * - quoted: quotations created in the period that were sent (also when closed later), by quote date.
 * - acceptedQuoted: quotations whose acceptance was recorded in the period (once per quotation).
 * - paymentsReceived: payments dated in the period, net of reversal rows dated in the period.
 *   This is gross cash in; "collected" in the MIS finance table is the allocated part of it.
 */

export type MoneyQuote = { id: string; quoteDate: string; status: string; amountMinor: number; currency: string; neverSent?: boolean }
export type MoneyPayment = { paymentDate: string; amountMinor: number; currency: string; reversesPaymentId: string | null }

export type BdMoneyExtras = {
  currency: string
  quotedMinor: number
  quotedCount: number
  acceptedQuotedMinor: number
  paymentsReceivedMinor: number
  paymentsReceivedCount: number
}

export function bdMoneyExtras(
  quotes: readonly MoneyQuote[],
  acceptedQuoteIdsInPeriod: ReadonlySet<string>,
  payments: readonly MoneyPayment[],
  from: string,
  to: string,
): BdMoneyExtras[] {
  const inPeriod = (d: string) => d >= from && d <= to
  const currencies = [...new Set([...quotes.map((q) => q.currency), ...payments.map((p) => p.currency)])].sort()
  return currencies.map((currency) => {
    const quoted = quotes.filter((q) => q.currency === currency && q.status !== "Draft" && !q.neverSent && inPeriod(q.quoteDate))
    const accepted = quotes.filter((q) => q.currency === currency && acceptedQuoteIdsInPeriod.has(q.id))
    const received = payments.filter((p) => p.currency === currency && inPeriod(p.paymentDate))
    return {
      currency,
      quotedMinor: quoted.reduce((sum, q) => sum + q.amountMinor, 0),
      quotedCount: quoted.length,
      acceptedQuotedMinor: accepted.reduce((sum, q) => sum + q.amountMinor, 0),
      paymentsReceivedMinor: received.reduce((sum, p) => sum + (p.reversesPaymentId ? -p.amountMinor : p.amountMinor), 0),
      paymentsReceivedCount: received.filter((p) => !p.reversesPaymentId).length,
    }
  })
}
