"use client"

import type { ReactNode } from "react"
import { PopupButton } from "@/components/business-development/popup"
import { confirmDialog } from "@/components/confirm-dialog"
import { MONEY_TYPING, moneyNumber, SelectField, SubmitButton, TextField, ValidatedForm, type Option } from "@/components/form/form-kit"
import { useSubmissionKey } from "@/components/form/submission-key"
import { allocatePaymentAction, reversePaymentAction } from "../business-development/actions"

type Props = {
  paymentId: string
  name: string
  reversed: boolean
  /** Unpaid invoices this money can still go to. */
  invoices: Option[]
  amount: string
  /** The archive control, for those who may use it. */
  archive?: ReactNode
}

/** What can still be done with a payment: put what is left on an invoice, or correct a mistake. */
export function PaymentActions({ paymentId, name, reversed, invoices, amount, archive }: Props) {
  const allocate = useSubmissionKey(allocatePaymentAction)
  if (reversed)
    return archive ? (
      <PopupButton label="Archive" variant="ghost" buttonSize="sm" title="Archive this payment" description={name} size="sm">
        {archive}
      </PopupButton>
    ) : null
  return (
    <div className="flex flex-wrap justify-end gap-1">
      {amount && (
        <PopupButton label="Put on invoice" variant="secondary" buttonSize="sm" title="Put this money on an invoice" description={name} stay="Payment put on the invoice.">
          <ValidatedForm action={allocate} errorTitle="Allocation not saved" className="grid gap-4">
            <input type="hidden" name="paymentId" value={paymentId} />
            <SelectField name="invoiceId" label="Invoice" required options={invoices} defaultValue={invoices[0]?.value} />
            <TextField
              name="allocationAmount"
              label="Amount"
              inputMode="decimal"
              allow={MONEY_TYPING}
              validate={(v) => (moneyNumber(v) > 0 ? null : "Enter an amount above 0.")}
              required
              defaultValue={amount}
            />
            <SubmitButton>Put on invoice</SubmitButton>
          </ValidatedForm>
        </PopupButton>
      )}
      <PopupButton label="Correct" variant="ghost" buttonSize="sm" title="Correct a mistake" description={name} stay="Payment reversed.">
        <CorrectPayment paymentId={paymentId} archive={archive} />
      </PopupButton>
    </div>
  )
}

export function CorrectPayment({ paymentId, archive }: Pick<Props, "paymentId" | "archive">) {
  return (
    <>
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
        className="grid gap-4"
      >
        <input type="hidden" name="paymentId" value={paymentId} />
        <p className="text-body-sm text-muted-foreground">Reversing takes the money off its invoices. The payment stays visible as reversed.</p>
        <TextField name="reason" label="What went wrong?" required maxLength={1000} />
        <SubmitButton variant="destructive" pendingText="Reversing…">
          Reverse payment
        </SubmitButton>
      </ValidatedForm>
      {archive && <div className="mt-5 border-t border-border pt-4">{archive}</div>}
    </>
  )
}
