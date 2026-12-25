"use client"

import { PopupButton } from "@/components/business-development/popup"
import { SelectField, SubmitButton, TextField, ValidatedForm } from "@/components/form/form-kit"
import { quotationClosings } from "@/lib/business-development/rules"
import { quotationStatusChanged } from "@/lib/quotation-sent"
import { decideQuotationFormAction } from "../../business-development/actions"
import { useQuotationStatus } from "../quotation-status"

const LABEL = { Rejected: "They said no", Expired: "They never answered, it expired" } as const

/** Closes an open quotation without work. There only while the server allows it from the status that is shown. */
export function ClientSaidNo({ id, number, status }: { id: string; number: string; status: string }) {
  const shown = useQuotationStatus(id, status)
  if (!quotationClosings(shown).length) return null
  return (
    <PopupButton label="Client said no" buttonSize="sm" title="Close this quotation" description={number} size="sm" stay="Quotation closed.">
      <QuotationDecisionForm id={id} status={shown} />
    </PopupButton>
  )
}

export function QuotationDecisionForm({ id, status }: { id: string; status: string }) {
  const statuses = quotationClosings(status).map((value) => ({ value, label: LABEL[value] }))
  if (!statuses.length) return null
  return (
    <ValidatedForm
      action={async (form) => {
        const result = await decideQuotationFormAction(form)
        // Header, track and buttons follow at once; the page then refreshes until the server confirms it (lib/quotation-sent.ts).
        if (result && !result.error && result.redirectTo) quotationStatusChanged(id, String(form.get("status") ?? ""))
        return result
      }}
      errorTitle="Quotation decision not saved"
      className="grid gap-4"
    >
      <input type="hidden" name="quotationId" value={id} />
      <input type="hidden" name="back" value="detail" />
      <SelectField name="status" label="What happened?" required options={statuses} defaultValue={statuses[0].value} />
      <TextField name="reason" label="Reason" required maxLength={500} placeholder="Too expensive, chose someone else…" />
      <SubmitButton>Close quotation</SubmitButton>
    </ValidatedForm>
  )
}
