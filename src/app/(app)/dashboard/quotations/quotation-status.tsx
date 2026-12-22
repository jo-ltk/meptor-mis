"use client"

import { useSyncExternalStore } from "react"
import { useRouter } from "next/navigation"
import { onQuotationSent, shownQuotationStatus } from "@/lib/quotation-sent"
import { useRefreshUntilConfirmed } from "@/lib/use-refresh-until-confirmed"

/** The status that changes to Sent the moment "Mark as sent" succeeds. */
export function useQuotationStatus(quotationId: string, status: string) {
  const read = () => shownQuotationStatus(quotationId, status)
  return useSyncExternalStore(onQuotationSent, read, read)
}

/**
 * Quotation status that flips to Sent the moment Mark-as-sent succeeds, instead of waiting for
 * the server-rendered cell to refresh (a slow/stale refresh left it reading Draft, TEST17).
 * Polls refresh until the server status confirms.
 */
export function QuotationStatus({ quotationId, status }: { quotationId: string; status: string }) {
  const router = useRouter()
  const shown = useQuotationStatus(quotationId, status)
  useRefreshUntilConfirmed(router, shown !== status)
  return <>{shown}</>
}
