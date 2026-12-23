"use client"

import { useRouter } from "next/navigation"
import { buttonClass } from "@/components/business-development/shared"
import { SubmitButton, ValidatedForm } from "@/components/form/form-kit"
import { confirmDialog } from "@/components/confirm-dialog"
import { quotationStatusChanged } from "@/lib/quotation-sent"
import { useRefreshUntilConfirmed } from "@/lib/use-refresh-until-confirmed"
import { decideQuotationFormAction } from "../../business-development/actions"
import { MarkSentButton } from "../mark-sent-button"
import { useQuotationStatus } from "../quotation-status"
import { QuotationDecisionForm } from "./quotation-decision-form"

/** What can be done with an open quotation. Follows the shown status, so Accept is there as soon as it has been marked as sent. */
export function QuotationDecision({ id, quoteNumber, status }: { id: string; quoteNumber: string; status: string }) {
  const router = useRouter()
  const shown = useQuotationStatus(id, status)
  // A transition recorded in this tab (Sent/Rejected/Expired) is only confirmed when the refreshed page
  // carries it: keep refreshing until then, so the header and status history catch up in-page instead
  // of waiting for a manual reload.
  useRefreshUntilConfirmed(router, shown !== status)
  return (
    <div className="grid gap-4">
      {shown === "Draft" && (
        <MarkSentButton quotationId={id} quoteNumber={quoteNumber} className={buttonClass}>
          Mark as sent
        </MarkSentButton>
      )}
      {shown === "Sent" && (
        <ValidatedForm
          action={async (form) => {
            const result = await decideQuotationFormAction(form)
            if (result && !result.error && result.redirectTo) quotationStatusChanged(id, "Accepted")
            return result
          }}
          beforeSubmit={() =>
            confirmDialog({ title: "Accept this quotation? A work order is created once.", confirmLabel: "Accept" })
          }
          errorTitle="Quotation not accepted"
        >
          <input type="hidden" name="quotationId" value={id} />
          <input type="hidden" name="back" value="detail" />
          <input type="hidden" name="status" value="Accepted" />
          <SubmitButton>Accept and create work order</SubmitButton>
        </ValidatedForm>
      )}
      <QuotationDecisionForm id={id} status={shown} />
    </div>
  )
}
