"use client"

import { DateField, SubmitButton, TextField, ValidatedForm, MONEY_TYPING, moneyNumber } from "@/components/form/form-kit"
import { invoiceAmountProblem, invoiceVersion } from "@/lib/business-development/rules"
import { updateInvoiceAction } from "../../business-development/actions"
import { VersionInput } from "@/components/business-development/version-input"


export function InvoiceEditForm({
  invoice,
  agreedAmount,
  leftMinor,
}: {
  invoice: { id: string; invoiceNumber: string; amount: number; invoiceDate: string; dueDate: string | null; currency: string }
  agreedAmount: string
  /** The most this invoice can be: the agreed amount less the other invoices of the work order. */
  leftMinor: number
}) {
  return (
    <ValidatedForm action={updateInvoiceAction} errorTitle="Invoice not saved" className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
      <input type="hidden" name="invoiceId" value={invoice.id} />
      <VersionInput value={invoiceVersion({ ...invoice, amountMinor: Math.round(invoice.amount * 100) })} />
      <TextField name="invoiceNumber" label="Invoice number" required maxLength={80} defaultValue={invoice.invoiceNumber} />
      <TextField
        name="amount"
        label={`Amount (${invoice.currency})`}
        required
        inputMode="decimal"
        allow={MONEY_TYPING}
        validate={(v) => invoiceAmountProblem(moneyNumber(v), leftMinor, invoice.currency)}
        defaultValue={invoice.amount.toFixed(2)}
      />
      <DateField name="invoiceDate" label="Invoice date" required defaultValue={invoice.invoiceDate} />
      <DateField name="dueDate" label="Due date" defaultValue={invoice.dueDate ?? ""} />
      <p className="text-xs text-muted-foreground sm:col-span-2">
        The total of all invoices on this work order cannot exceed its agreed amount of {agreedAmount}.
      </p>
      <SubmitButton className="sm:col-span-2">Save invoice</SubmitButton>
    </ValidatedForm>
  )
}
