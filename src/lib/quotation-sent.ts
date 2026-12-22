/**
 * Quotations marked as sent in this tab. Every place that shows the quotation reads it, so the list, the detail header and the buttons
 * change together, without waiting for the refreshed page. A sent quotation never goes back to Draft, so an entry never becomes wrong.
 */
const sent = new Set<string>()
const listeners = new Set<() => void>()

export function quotationWasSent(id: string) {
  sent.add(id)
  for (const l of listeners) l()
}

export function onQuotationSent(listener: () => void) {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** The status to show: what the server last said, unless this tab already knows better. */
export const shownQuotationStatus = (id: string, status: string) => (status === "Draft" && sent.has(id) ? "Sent" : status)
