"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { useRefreshUntilConfirmed } from "@/lib/use-refresh-until-confirmed"

export const QUOTATION_SENT_EVENT = "meptor:quotation-sent"

/**
 * Quotation status that flips to Sent the moment Mark-as-sent succeeds, instead of waiting for
 * the server-rendered cell to refresh (a slow/stale refresh left it reading Draft, TEST17).
 * Polls refresh until the server status confirms.
 */
export function QuotationStatus({ quotationId, status }: { quotationId: string; status: string }) {
  const router = useRouter()
  const [sentOptimistic, setSentOptimistic] = useState(false)
  useEffect(() => {
    const onSent = (e: Event) => {
      if ((e as CustomEvent<string>).detail === quotationId) setSentOptimistic(true)
    }
    window.addEventListener(QUOTATION_SENT_EVENT, onSent)
    return () => window.removeEventListener(QUOTATION_SENT_EVENT, onSent)
  }, [quotationId])
  const shown = sentOptimistic && status === "Draft" ? "Sent" : status
  useRefreshUntilConfirmed(router, sentOptimistic && status === "Draft")
  return <>{shown}</>
}
