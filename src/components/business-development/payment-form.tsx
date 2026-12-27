"use client"

import { useEffect, useRef, useState } from "react"
import type { Source } from "@/components/drop-to-fill/drop-to-fill"
import { FormDropToFill } from "@/components/drop-to-fill/form-drop-to-fill"
import { Input } from "@ui-sdk/react/input"
import { createPaymentAction } from "@/app/(app)/dashboard/business-development/actions"
import { paymentDefaultsAction } from "@/app/(app)/dashboard/business-development/flow-actions"
import {
  CancelButton,
  DateField,
  MONEY_TYPING,
  moneyNumber,
  SelectField,
  SubmitButton,
  TextareaField,
  TextField,
  useFormFill,
  useFormValue,
  useFormValues,
  ValidatedForm,
} from "@/components/form/form-kit"
import { FormMore } from "@/components/records/form-more"
import { controlClass } from "@/components/ui/control"
import type { CompanyChoice } from "@/lib/business-development/flow"
import { spreadPayment, type OpenInvoice } from "@/lib/business-development/next-step"
import { readPayment } from "@/lib/business-development/paste"
import { formatMinorAmount, PAYMENT_METHODS } from "@/lib/business-development/rules"
import { formatDate } from "@/lib/dates"
import { readPaymentText } from "@/lib/drop-to-fill/readers"
import { cn } from "@/lib/utils"
import { answerOf } from "@/lib/use-action"
import { CompanyField } from "./company-field"

export type PaymentDefaults = Extract<Awaited<ReturnType<typeof paymentDefaultsAction>>, { ok: true }>["data"]

const minor = (text: string | undefined) => Math.round(moneyNumber(text ?? "") * 100) || 0
const major = (amountMinor: number) => (amountMinor / 100).toFixed(2)

/** Inside the form's fields, so a payment entered after a saved one gets its own key instead of being taken for a retry. */
function IdempotencyKeyInput() {
  const [idempotencyKey] = useState<string>(() => crypto.randomUUID())
  return <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
}

/** The invoice this payment is for: the one it was opened from, or the only one still unpaid. */
const invoiceFor = (invoices: OpenInvoice[], invoiceId?: string) =>
  invoices.find((x) => x.id === invoiceId) ?? (invoices.length === 1 ? invoices[0] : undefined)

/** One form for every place a payment is recorded: the popup and the Record payment page. */
export function PaymentForm({
  defaults,
  company,
  invoiceId,
  cancelHref,
}: {
  defaults: PaymentDefaults
  /** Known already: opened from a company or one of its invoices. */
  company?: { id: string; name: string }
  invoiceId?: string
  cancelHref?: string
}) {
  const start = invoiceFor(defaults.invoices, invoiceId)
  return (
    <ValidatedForm action={createPaymentAction} errorTitle="Payment not saved" className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
      <IdempotencyKeyInput />
      <Fields defaults={defaults} company={company} start={start} />
      <div className="flex flex-col-reverse gap-2 sm:col-span-2 sm:flex-row sm:justify-end">
        {cancelHref && <CancelButton href={cancelHref} />}
        <SubmitButton className="max-sm:w-full">Record payment</SubmitButton>
      </div>
    </ValidatedForm>
  )
}

function Fields({ defaults, company, start }: { defaults: PaymentDefaults; company?: { id: string; name: string }; start?: OpenInvoice }) {
  const fill = useFormFill()
  const [picked, setPicked] = useState<CompanyChoice | { id: string; name: string } | null>(company ?? null)
  const [invoices, setInvoices] = useState(defaults.invoices)
  const [chosen, setChosen] = useState(start?.id)
  const values = useFormValues()
  // Nobody is chosen any more once the name is taken out of the field.
  const companyId = company?.id ?? (values.company?.trim() ? picked?.id : undefined)
  /** The amount this form put in by itself: another company may replace it, what staff typed may not be. */
  const [ownAmount, setOwnAmount] = useState(start ? major(start.outstandingMinor) : "")
  const now = useRef({ values, ownAmount })
  useEffect(() => {
    now.current = { values, ownAmount }
  })
  const pasted = useRef("")
  /** The company the pasted message named. */
  const named = useRef("")

  useEffect(() => {
    if (company || !companyId) return
    let current = true
    void answerOf(() => paymentDefaultsAction(companyId)).then((r) => {
      if (!current || !r.ok) return
      const { invoices, method, today, companies } = r.data
      const message = pasted.current ? readPayment(pasted.current, { today, companies, invoices }) : null
      const invoice = invoiceFor(invoices, message?.invoiceId)
      const typed = now.current.values.amount?.trim() ?? ""
      const keep = typed !== "" && typed !== now.current.ownAmount
      const amount = !keep && invoice ? major(invoice.outstandingMinor) : ""
      setOwnAmount(amount)
      setInvoices(invoices)
      setChosen(invoice?.id)
      fill({
        ...(message?.method || !method ? {} : { method }),
        ...(keep ? {} : { amount }),
        ...(invoice ? { currency: invoice.currency } : {}),
      })
    })
    return () => void (current = false)
  }, [company, companyId, fill])

  function read({ text, picture }: Source) {
    pasted.current = text
    const { company: payer, invoiceId: paid, ...found } = readPaymentText(text, { today: defaults.today, companies: defaults.companies, invoices }, { picture })
    if (paid) setChosen(paid)
    const typed = now.current.values.company?.trim() ?? ""
    if (company || (typed && typed !== named.current)) return { ...found, values: { ...found.values, company: undefined } }
    named.current = payer?.name ?? ""
    if (payer) setPicked(payer)
    return found
  }

  return (
    <>
      <FormDropToFill
        compact
        section="payment"
        className="sm:col-span-2"
        read={read}
        replaceable={{ amount: ownAmount, paymentDate: defaults.today, method: defaults.method }}
      />
      <input type="hidden" name="companyId" value={companyId ?? ""} />
      {!company && (
        <CompanyField
          label="Who paid?"
          companies={defaults.companies}
          hint={(known, typed) => (known || typed.trim().length < 3 ? undefined : "Choose a company from the list")}
          onPick={(c) => {
            setPicked(c)
            if (!c) setInvoices([])
          }}
        />
      )}
      <TextField
        name="amount"
        label="Amount received"
        required
        inputMode="decimal"
        allow={MONEY_TYPING}
        validate={(v) => (moneyNumber(v) > 0 ? null : "Enter an amount above 0.")}
        placeholder="0.00"
        defaultValue={start ? major(start.outstandingMinor) : ""}
      />
      <DateField name="paymentDate" label="Received on" required defaultValue={defaults.today} max={defaults.today} />
      <SelectField
        name="method"
        label="How was it paid?"
        required
        requiredMessage="Choose how this payment was received."
        placeholder="Choose a payment method"
        options={PAYMENT_METHODS.map((value) => ({ value, label: value }))}
        defaultValue={defaults.method}
      />
      {companyId && <Split invoices={invoices} chosen={chosen} currency={start?.currency ?? defaults.baseCurrency} />}
      <FormMore
        title="More details"
        description="Reference number, currency, notes"
        names={["reference", "notes"]}
        className="sm:col-span-2"
      >
        <TextField name="reference" label="Reference (UTR, cheque no.)" maxLength={120} />
        <SelectField
          name="currency"
          label="Currency"
          options={defaults.currencies.map((value) => ({ value, label: value }))}
          defaultValue={start?.currency ?? defaults.baseCurrency}
        />
        <TextareaField name="notes" label="Notes" maxLength={4000} rows={2} className="sm:col-span-2" />
      </FormMore>
    </>
  )
}

/** Shows which invoices the money goes to. Worked out by itself; staff can type their own amounts instead. */
function Split({ invoices, chosen, currency: first }: { invoices: OpenInvoice[]; chosen?: string; currency: string }) {
  const amount = minor(useFormValue("amount"))
  const currency = useFormValue("currency") || first
  const [own, setOwn] = useState<Record<string, string> | null>(null)
  const list = invoices.filter((x) => x.currency === currency)
  const auto = spreadPayment(amount, invoices, currency, chosen)
  const parts = own ? Object.fromEntries(Object.entries(own).map(([id, v]) => [id, minor(v)])) : auto
  const used = list.reduce((sum, x) => sum + (parts[x.id] ?? 0), 0)
  const left = amount - used
  const money = (n: number) => formatMinorAmount(n, currency)
  if (!list.length)
    return (
      <p className="rounded-xl bg-muted/50 px-4 py-3 text-body-sm text-muted-foreground sm:col-span-2">
        No unpaid {currency} invoice for this company. The money is saved as an advance and can be put on an invoice later.
      </p>
    )
  const shown = own ? list : list.filter((x) => parts[x.id])
  return (
    // The amounts here are their own state, not form-kit fields; the server checks every part again.
    <section aria-label="Where this money goes" className="grid gap-3 rounded-xl border border-border bg-muted/30 p-4 sm:col-span-2">
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-medium">Where this money goes</h3>
        <button
          type="button"
          className="rounded-sm text-body-sm font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/45"
          onClick={() => setOwn(own ? null : Object.fromEntries(Object.entries(auto).map(([id, n]) => [id, major(n)])))}
        >
          {own ? "Do it for me" : "Change"}
        </button>
      </div>
      {shown.length > 0 ? (
        <ul className="grid gap-2">
          {shown.map((x) => (
            <li key={x.id} className="flex items-center justify-between gap-3">
              <span className="min-w-0">
                <span className="block truncate font-medium">{x.number}</span>
                <span className="block text-caption text-muted-foreground">
                  {money(x.outstandingMinor)} unpaid{x.dueDate ? ` · due ${formatDate(x.dueDate)}` : ""}
                </span>
              </span>
              <input type="hidden" name="invoiceId" value={x.id} />
              {own ? (
                <Input
                  name="allocationAmount"
                  aria-label={`Amount for ${x.number}`}
                  inputMode="decimal"
                  placeholder="0.00"
                  value={own[x.id] ?? ""}
                  onValueChange={(v) => MONEY_TYPING.test(v) && setOwn({ ...own, [x.id]: v })}
                  className={cn(controlClass, "w-32 text-right tabular-nums")}
                />
              ) : (
                <span className="shrink-0 text-right">
                  <input type="hidden" name="allocationAmount" value={major(parts[x.id])} />
                  <span className="block font-medium tabular-nums">{money(parts[x.id])}</span>
                  <span className="block text-caption text-muted-foreground">
                    {parts[x.id] >= x.outstandingMinor ? "Paid in full" : `${money(x.outstandingMinor - parts[x.id])} still to pay`}
                  </span>
                </span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-body-sm text-muted-foreground">Type the amount and this fills itself, oldest invoice first.</p>
      )}
      {left !== 0 && amount > 0 && (
        <p role="status" className={cn("text-body-sm", left < 0 ? "text-destructive" : "text-muted-foreground")}>
          {left > 0
            ? `${money(left)} is left over. It is kept as an advance for this company.`
            : `That is ${money(-left)} more than the payment. Lower one of the amounts.`}
        </p>
      )}
    </section>
  )
}
