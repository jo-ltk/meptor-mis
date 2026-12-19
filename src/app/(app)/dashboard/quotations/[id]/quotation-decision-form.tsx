"use client"

import { SelectField, SubmitButton, TextField, ValidatedForm } from "@/components/form/form-kit"
import { decideQuotationFormAction } from "../../business-development/actions"

export function QuotationDecisionForm({ id, canExpire }: { id: string; canExpire: boolean }) {
  const statuses = [{ value: "Rejected", label: "Reject" }, ...(canExpire ? [{ value: "Expired", label: "Mark expired" }] : [])]
  return (
    <details>
      <summary className="cursor-pointer text-sm font-medium">Reject or expire instead</summary>
      <div className="pt-3">
    <ValidatedForm
      action={decideQuotationFormAction}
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
