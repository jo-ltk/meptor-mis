"use client"

import { DateField, SubmitButton, TextField, ValidatedForm, MONEY_TYPING, moneyNumber } from "@/components/form/form-kit"
import { updateInvoiceAction } from "../../business-development/actions"
import { buttonClass } from "@/components/business-development/shared"

export function InvoiceEditForm({
  invoice,
  agreedAmount,
}: {
  invoice: { id: string; invoiceNumber: string; amount: number; invoiceDate: string; dueDate: string | null; currency: string }
  agreedAmount: string
}) {
  return (
    <ValidatedForm action={updateInvoiceAction} errorTitle="Invoice not saved" className="mt-3 grid gap-x-4 gap-y-3 sm:grid-cols-2">
      <input type="hidden" name="invoiceId" value={invoice.id} />
      <TextField name="invoiceNumber" label="Invoice number" required maxLength={80} defaultValue={invoice.invoiceNumber} />
      <TextField
        name="amount"
        label={`Amount (${invoice.currency})`}
        required
        inputMode="decimal"
        allow={MONEY_TYPING}
        validate={(v) => (moneyNumber(v) > 0 ? null : "Enter an amount above 0.")}
        defaultValue={invoice.amount.toFixed(2)}
      />
      <DateField name="invoiceDate" label="Invoice date" required defaultValue={invoice.invoiceDate} />
      <DateField name="dueDate" label="Due date" defaultValue={invoice.dueDate ?? ""} />
      <p className="text-xs text-muted-foreground sm:col-span-2">
        The total of all invoices on this work order cannot exceed its agreed amount of {agreedAmount}.
      </p>
      <SubmitButton className={`${buttonClass} sm:col-span-2`}>Save invoice</SubmitButton>
    </ValidatedForm>
  )
}
