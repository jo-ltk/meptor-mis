"use client"

import { useState } from "react"
import {
  DateField,
  FormSection,
  SelectField,
  CancelButton,
  SubmitButton,
  TextareaField,
  TextField,
  ValidatedForm,
  MONEY_TYPING,
  moneyNumber,
} from "@/components/form/form-kit"
import type { Option } from "@/components/form/form-kit"
import { CreditCardIcon, FileTextIcon, NotebookPenIcon } from "lucide-react"
import { createPaymentAction } from "../../business-development/actions"
import { PAYMENT_METHODS } from "@/lib/business-development/rules"

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" })

/** Inside the form's fields, so a payment entered after a saved one gets its own key instead of being taken for a retry. */
function IdempotencyKeyInput() {
  const [idempotencyKey] = useState<string>(() => crypto.randomUUID())
  return <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
}

export function PaymentForm({
  companyId,
  currencies,
  baseCurrency,
  invoices,
  preselect,
}: {
  companyId: string
  currencies: string[]
  baseCurrency: string
  invoices: Option[]
  preselect: string
}) {
  const [paymentDate] = useState<string>(() => today())
  const currencyOptions: Option[] = currencies.map((value) => ({ value, label: value }))
  return (
    <ValidatedForm
      action={createPaymentAction}
      errorTitle="Payment not saved"
      className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] xl:grid-cols-[minmax(0,1fr)_24rem]"
    >
      <IdempotencyKeyInput />
      <input type="hidden" name="companyId" value={companyId} />
      <div className="grid min-w-0 gap-4">
        <FormSection icon={CreditCardIcon} title="Payment" description="Enter the payment received and its reference details.">
          <DateField name="paymentDate" label="Payment received date" required defaultValue={paymentDate} max={paymentDate} />
          <TextField
            name="amount"
            label="Amount"
            required
            inputMode="decimal"
            allow={MONEY_TYPING}
            validate={(v) => (moneyNumber(v) > 0 ? null : "Enter an amount above 0.")}
            placeholder="0.00"
          />
          <SelectField name="currency" label="Currency" options={currencyOptions} defaultValue={baseCurrency} />
          <SelectField
            name="method"
            label="Payment method"
            required
            requiredMessage="Choose how this payment was received."
            placeholder="Choose a payment method"
            options={PAYMENT_METHODS.map((value) => ({ value, label: value }))}
          />
          <TextField name="reference" label="Reference" placeholder="Unique per company" maxLength={120} />
        </FormSection>
        <FormSection
          icon={FileTextIcon}
          title="Allocate to invoices"
          description="Allocations are optional. They must match the payment currency and cannot exceed the payment or an invoice's outstanding balance."
        >
          {invoices.length ? (
            Array.from({ length: Math.min(4, invoices.length) }, (_, i) => (
              <div className="grid gap-3 sm:grid-cols-2 sm:col-span-2" key={i}>
                <SelectField
                  name="invoiceId"
                  label={`Invoice ${i + 1}`}
                  options={[{ value: "", label: "Unallocated" }, ...invoices]}
                  defaultValue={i === 0 ? preselect : ""}
                  placeholder="Unallocated"
                />
                <TextField
                  name="allocationAmount"
                  label="Allocation amount"
                  inputMode="decimal"
                  allow={MONEY_TYPING}
                  validate={(v) => (!v || moneyNumber(v) > 0 ? null : "Enter an amount above 0.")}
                  placeholder="0.00"
                />
              </div>
            ))
          ) : (
            <p className="text-sm text-muted-foreground sm:col-span-2">
              This company has no unpaid invoices; the payment will be recorded as unapplied.
            </p>
          )}
          <p className="text-sm text-muted-foreground sm:col-span-2">
            Unallocated amounts can be applied later from the Payments register.
          </p>
        </FormSection>
        <FormSection icon={NotebookPenIcon} title="Notes">
          <TextareaField name="notes" label="Notes" maxLength={4000} rows={4} className="sm:col-span-2" />
        </FormSection>
      </div>
      <aside className="grid min-w-0 gap-4 lg:sticky lg:top-4">
        <div className="grid gap-3 rounded-2xl border border-border bg-card p-4 shadow-xs sm:p-5">
          <div className="grid gap-2">
            <SubmitButton className="w-full">Record payment</SubmitButton>
            <CancelButton href="/dashboard/payments" className="w-full" />
          </div>
          <p className="text-caption text-muted-foreground">
            Fields marked <span className="text-destructive">*</span> are required.
          </p>
        </div>
      </aside>
    </ValidatedForm>
  )
}
