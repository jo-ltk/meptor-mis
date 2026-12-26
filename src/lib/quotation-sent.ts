import { closeTip } from "@/lib/next-step-tip"

/**
 * Quotation statuses changed in this tab. Every place that shows the quotation reads it, so the list, the detail
 * header, the history actions and the buttons change together, without waiting for the refreshed page.
 *
 * A single router.refresh() after a transition can land with the pre-transition payload (the pooled connection
 * serves the page as it was), which left Expire and Mark-as-sent showing the old status/history/actions in-page
 * while Reject happened to refresh in time. So every transition — Sent, Accepted, Rejected, Expired — records
 * its result here at once, and the page keeps refreshing until the server status confirms it
 * (useRefreshUntilConfirmed in quotation-status.tsx). Transitions only move forward
 * (Draft → Sent → Accepted/Rejected/Expired), so an entry can never become wrong: a later server status at the
 * same or a further step always wins over an earlier entry.
 */
const changed = new Map<string, string>()
const listeners = new Set<() => void>()

const RANK: Record<string, number> = { Draft: 0, Sent: 1, Accepted: 2, Rejected: 2, Expired: 2 }

export function quotationStatusChanged(id: string, status: string) {
  if ((RANK[status] ?? -1) < (RANK[changed.get(id) ?? ""] ?? -1)) return
  changed.set(id, status)
  if (status !== "Sent") closeTip(id)
  for (const l of listeners) l()
}

export function quotationWasSent(id: string) {
  quotationStatusChanged(id, "Sent")
}

export function onQuotationSent(listener: () => void) {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** The status to show: what the server last said, unless this tab already knows a further step. */
export function shownQuotationStatus(id: string, status: string): string {
  const known = changed.get(id)
  return known && (RANK[known] ?? -1) > (RANK[status] ?? -1) ? known : status
}
