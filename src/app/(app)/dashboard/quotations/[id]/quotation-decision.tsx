"use client"

import { buttonClass } from "@/components/business-development/shared"
import { SubmitButton } from "@/components/business-development/form-controls"
import { decideQuotationAction } from "../../business-development/actions"
import { MarkSentButton } from "../mark-sent-button"
import { useQuotationStatus } from "../quotation-status"
import { QuotationDecisionForm } from "./quotation-decision-form"

/** What can be done with an open quotation. Follows the shown status, so Accept is there as soon as it has been marked as sent. */
export function QuotationDecision({ id, quoteNumber, status }: { id: string; quoteNumber: string; status: string }) {
  const shown = useQuotationStatus(id, status)
  return (
    <div className="grid gap-4">
      {shown === "Draft" && (
        <MarkSentButton quotationId={id} quoteNumber={quoteNumber} className={buttonClass}>
          Mark as sent
        </MarkSentButton>
      )}
      {shown === "Sent" && (
        <form action={decideQuotationAction}>
          <input type="hidden" name="quotationId" value={id} />
          <input type="hidden" name="back" value="detail" />
          <input type="hidden" name="status" value="Accepted" />
          <SubmitButton className={buttonClass} confirm="Accept this quotation? A work order is created once.">
            Accept and create work order
          </SubmitButton>
        </form>
      )}
      <QuotationDecisionForm id={id} canExpire={shown === "Sent"} />
    </div>
  )
}
