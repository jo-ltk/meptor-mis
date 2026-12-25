"use client"

import { useSyncExternalStore } from "react"
import { useRouter } from "next/navigation"
import { BdStatus } from "@/components/business-development/bd-list"
import { NextStep } from "@/components/business-development/deal-track"
import { StepButton } from "@/components/business-development/steps"
import { quotationStep, type Can } from "@/lib/business-development/next-step"
import { onQuotationSent, shownQuotationStatus } from "@/lib/quotation-sent"
import { useRefreshUntilConfirmed } from "@/lib/use-refresh-until-confirmed"

/** The status that changes the moment a step of the quotation succeeds, instead of waiting for the refreshed page (TEST17). */
export function useQuotationStatus(quotationId: string, status: string) {
  const read = () => shownQuotationStatus(quotationId, status)
  return useSyncExternalStore(onQuotationSent, read, read)
}

/** Refreshes the page until the server confirms the shown status. */
export function QuotationStatus({ quotationId, status, badge }: { quotationId: string; status: string; badge?: boolean }) {
  const router = useRouter()
  const shown = useQuotationStatus(quotationId, status)
  useRefreshUntilConfirmed(router, shown !== status)
  return badge ? <BdStatus status={shown} /> : <>{shown}</>
}

/** Under the status history while the page behind still carries the entries from before the step just taken. */
export function QuotationHistoryPending({ quotationId, status }: { quotationId: string; status: string }) {
  const shown = useQuotationStatus(quotationId, status)
  if (shown === status) return null
  return (
    <p role="status" className="mt-2 text-body-sm text-muted-foreground">
      {status} to {shown}, just now. Updating the history…
    </p>
  )
}

type Props = { id: string; number: string; status: string; can: Can }

/** The next step of a quotation. Follows the shown status, so "Client said yes" is there as soon as it has been marked as sent. */
export function QuotationStepButton({ id, number, status, can }: Props) {
  const step = quotationStep({ id, number, status: useQuotationStatus(id, status) }, can)
  return step && <StepButton key={step.kind} step={step} size="sm" variant="secondary" />
}

export function QuotationNextStep({ id, number, status, can }: Props) {
  const step = quotationStep({ id, number, status: useQuotationStatus(id, status) }, can)
  return step && <NextStep key={step.kind} step={step} />
}
