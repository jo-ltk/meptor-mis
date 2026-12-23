"use client"

import { SelectField, SubmitButton, TextField, ValidatedForm } from "@/components/form/form-kit"
import { quotationClosings } from "@/lib/business-development/rules"
import { quotationStatusChanged } from "@/lib/quotation-sent"
import { decideQuotationFormAction } from "../../business-development/actions"

const LABEL = { Rejected: "Reject", Expired: "Mark as expired" } as const

/** Closes an open quotation without work. Offers what the server allows from this status (rules.ts); both need a reason. */
export function QuotationDecisionForm({ id, status }: { id: string; status: string }) {
  const statuses = quotationClosings(status).map((value) => ({ value, label: LABEL[value] }))
  if (!statuses.length) return null
  return (
    <details>
      <summary className="cursor-pointer text-sm font-medium">Reject or expire instead</summary>
      <div className="pt-3">
    <ValidatedForm
      action={async (form) => {
        const result = await decideQuotationFormAction(form)
        // Header, history and actions follow the decision at once (Expire used to stay "Sent" in-page
        // until a manual reload, while Reject refreshed in time); the page then refreshes until the
        // server status confirms it. See lib/quotation-sent.ts.
        if (result && !result.error && result.redirectTo) quotationStatusChanged(id, String(form.get("status") ?? ""))
        return result
      }}
      errorTitle="Quotation decision not saved"
      className="grid gap-x-4 gap-y-3 sm:grid-cols-2"
    >
      <input type="hidden" name="quotationId" value={id} />
      <input type="hidden" name="back" value="detail" />
      <SelectField name="status" label="Decision" required options={statuses} />
      <TextField
        name="reason"
        label="Reason"
        required
        maxLength={500}
        placeholder="Why it was rejected or expired"
        className="sm:col-span-2"
      />
      <SubmitButton className="sm:col-span-2">Save decision</SubmitButton>
    </ValidatedForm>
      </div>
    </details>
  )
}
