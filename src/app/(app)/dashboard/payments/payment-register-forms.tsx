"use client"

import { useId, useState, type ReactNode } from "react"
import { SelectField, SubmitButton, TextField, ValidatedForm, type Option, MONEY_TYPING, moneyNumber } from "@/components/form/form-kit"
import { allocatePaymentAction, reversePaymentAction } from "../business-development/actions"
import { confirmDialog } from "@/components/confirm-dialog"
import { buttonClass } from "@/components/business-development/shared"

export function PaymentRegisterForms({
  paymentId,
  invoices,
  amount,
  canAllocate,
  archive,
}: {
  paymentId: string
  invoices: Option[]
  amount: string
  canAllocate: boolean
  /** The archive control, for those who may use it. */
  archive?: ReactNode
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
      <PaymentCorrections label={archive ? "Reverse or archive payment…" : "Reverse payment…"}>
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
        {archive && <div className="mt-3 border-t border-border pt-3">{archive}</div>}
      </PaymentCorrections>
    </div>
  )
}

/** Corrections are rare: their controls do not exist on the page until the row's own link is pressed. */
export function PaymentCorrections({ label, startOpen = false, children }: { label: string; startOpen?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(startOpen)
  const id = useId()
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
        className="cursor-pointer rounded-sm text-sm text-destructive outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
      >
        {label}
      </button>
      {open && <div id={id}>{children}</div>}
    </div>
  )
}
