"use client"

import { SelectField, SubmitButton, TextField, ValidatedForm, type Option, MONEY_TYPING, moneyNumber } from "@/components/form/form-kit"
import { allocatePaymentAction, reversePaymentAction } from "../business-development/actions"
import { confirmDialog } from "@/components/confirm-dialog"
import { buttonClass } from "@/components/business-development/shared"

export function PaymentRegisterForms({
  paymentId,
  invoices,
  amount,
  canAllocate,
}: {
  paymentId: string
  invoices: Option[]
  amount: string
  canAllocate: boolean
}) {
  return (
    <div className="grid gap-3">
      {canAllocate &&
        (invoices.length ? (
          <ValidatedForm action={allocatePaymentAction} errorTitle="Allocation not saved" className="grid gap-x-4 gap-y-3">
            <input type="hidden" name="paymentId" value={paymentId} />
            <SelectField name="invoiceId" label="Allocate to invoice" required options={invoices} />
            <TextField
              name="allocationAmount"
              label="Amount"
              inputMode="decimal"
              allow={MONEY_TYPING}
              validate={(v) => (moneyNumber(v) > 0 ? null : "Enter an amount above 0.")}
              required
              defaultValue={amount}
            />
            <SubmitButton className={buttonClass}>Allocate</SubmitButton>
          </ValidatedForm>
        ) : (
          <p className="text-xs text-muted-foreground">No unpaid invoices available for allocation.</p>
        ))}
      <details>
        <summary className="cursor-pointer text-sm text-destructive">Reverse payment…</summary>
        <ValidatedForm
          action={reversePaymentAction}
          beforeSubmit={() =>
            confirmDialog({
              title: "Reverse this payment?",
              description: "The whole payment and all of its allocations to invoices will be reversed.",
              confirmLabel: "Reverse payment",
              destructive: true,
            })
          }
          errorTitle="Payment not reversed"
          className="mt-2 grid gap-x-4 gap-y-3"
        >
          <input type="hidden" name="paymentId" value={paymentId} />
          <TextField name="reason" label="Correction reason" required maxLength={1000} />
          <SubmitButton variant="destructive" pendingText="Reversing…" className="w-full">
            Reverse payment
          </SubmitButton>
        </ValidatedForm>
      </details>
    </div>
  )
}
