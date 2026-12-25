"use client"

import { createContext, useContext, useEffect, useMemo, useState } from "react"
import { usePathname, useRouter } from "next/navigation"
import { PlusIcon, WalletIcon } from "lucide-react"
import { toast } from "sonner"
import {
  addFollowUpAction,
  createInvoiceAction,
  createQuotationAction,
  decideQuotationFormAction,
  updateWorkAction,
} from "@/app/(app)/dashboard/business-development/actions"
import {
  invoiceDefaultsAction,
  paymentDefaultsAction,
  quotationDefaultsAction,
} from "@/app/(app)/dashboard/business-development/flow-actions"
import { MarkSentButton } from "@/app/(app)/dashboard/quotations/mark-sent-button"
import {
  ChoiceField,
  DateField,
  MONEY_TYPING,
  moneyNumber,
  SelectField,
  SubmitButton,
  TextareaField,
  TextField,
  useFormValue,
  ValidatedForm,
} from "@/components/form/form-kit"
import { FormDropToFill } from "@/components/drop-to-fill/form-drop-to-fill"
import { useSubmissionKey } from "@/components/form/submission-key"
import { FormMore } from "@/components/records/form-more"
import { Button, buttonVariants } from "@/components/ui/button"
import type { CompanyChoice } from "@/lib/business-development/flow"
import { STEP_LABEL, type Step } from "@/lib/business-development/next-step"
import { FOLLOW_UP_OUTCOMES, formatMinorAmount } from "@/lib/business-development/rules"
import { addDays, today } from "@/lib/dates"
import { readFollowUp, readInvoice } from "@/lib/drop-to-fill/readers"
import { quotationStatusChanged } from "@/lib/quotation-sent"
import { CompanyForm } from "./company-form"
import { PaymentForm } from "./payment-form"
import { EnquiryPopup } from "./enquiry-form"
import { Loaded, Popup, useRedraw } from "./popup"
import { QuotationItemsEditor } from "./quotation-items"

type Opened =
  | { step: Step; stay?: boolean }
  | { payment: true; company?: { id: string; name: string } }
  | { enquiry: true; company?: CompanyChoice }
  | { company: true }
const OpenContext = createContext<(what: Opened) => void>(() => {})

/**
 * Holds the open popup for a whole page. Not the button that opened it: its row can leave the list as soon as the save is through, and the
 * next popup (finished work goes on to its invoice) would go with it.
 */
export function StepHost({ children }: { children: React.ReactNode }) {
  const [opened, setOpened] = useState<{ what: Opened; n: number } | null>(null)
  const open = useMemo(() => (what: Opened) => setOpened((was) => ({ what, n: (was?.n ?? 0) + 1 })), [])
  const close = () => setOpened(null)
  const what = opened?.what
  return (
    <OpenContext.Provider value={open}>
      {children}
      {what && "step" in what && <StepPopup key={opened.n} step={what.step} stay={what.stay} onClose={close} />}
      {what && "payment" in what && <PaymentPopup key={opened.n} company={what.company} onClose={close} />}
      {what && "enquiry" in what && <EnquiryPopup key={opened.n} company={what.company} onClose={close} />}
      {what && "company" in what && what.company === true && (
        <Popup key={opened.n} title="New company" description="Only the name is needed" onClose={close}>
          <CompanyForm />
        </Popup>
      )}
    </OpenContext.Provider>
  )
}
export const useOpenPopup = () => useContext(OpenContext)

type Look = { variant?: React.ComponentProps<typeof Button>["variant"]; size?: "sm" | "default" | "lg"; className?: string }

/** The one button that moves a deal on. What it opens is filled in as far as the records allow. */
export function StepButton({ step, stay, variant, size, className }: Look & { step: Step; stay?: boolean }) {
  const open = useOpenPopup()
  if (step.kind === "send")
    return (
      <MarkSentButton quotationId={step.quotationId} quoteNumber={step.name} className={buttonVariants({ variant, size, className })}>
        {STEP_LABEL.send}
      </MarkSentButton>
    )
  return (
    <Button variant={variant} size={size} className={className} aria-label={`${STEP_LABEL[step.kind]}: ${step.name}`} onClick={() => open({ step, stay })}>
      {STEP_LABEL[step.kind]}
    </Button>
  )
}

/** Money came in, from whom is asked inside. In the header of every Business Development page. */
export function RecordPaymentButton({ company }: { company?: { id: string; name: string } }) {
  const open = useOpenPopup()
  return (
    <Button variant="outline" onClick={() => open({ payment: true, company })}>
      <WalletIcon />
      {STEP_LABEL.pay}
    </Button>
  )
}

export function NewEnquiryButton({ company, children = "New enquiry", ...look }: Look & { company?: CompanyChoice; children?: React.ReactNode }) {
  const open = useOpenPopup()
  return (
    <Button {...look} onClick={() => open({ enquiry: true, company })}>
      <PlusIcon />
      {children}
    </Button>
  )
}

export function NewCompanyButton() {
  const open = useOpenPopup()
  return (
    <Button variant="outline" onClick={() => open({ company: true })}>
      <PlusIcon />
      New company
    </Button>
  )
}

/** Opens a popup for a link from elsewhere ("+ New" in the top bar), then takes it out of the address so a reload does not open it again. */
export function OpenOnArrival({ what }: { what: "enquiry" | "company" }) {
  const open = useOpenPopup()
  const router = useRouter()
  const path = usePathname()
  useEffect(() => {
    open(what === "enquiry" ? { enquiry: true } : { company: true })
    router.replace(path, { scroll: false })
  }, [what, open, router, path])
  return null
}

function PaymentPopup({ company, invoiceId, name, onClose }: { company?: { id: string; name: string }; invoiceId?: string; name?: string; onClose: () => void }) {
  return (
    <Popup title="Record payment" description={name ?? company?.name ?? "Money you received"} stay="Payment recorded." onClose={onClose}>
      <Loaded load={() => paymentDefaultsAction(company?.id)}>
        {(d) => <PaymentForm defaults={d} company={company && { id: company.id, name: d.companies[0]?.name ?? company.name }} invoiceId={invoiceId} />}
      </Loaded>
    </Popup>
  )
}

function StepPopup({ step: first, stay, onClose: close }: { step: Step; stay?: boolean; onClose: () => void }) {
  const redraw = useRedraw()
  // Finished work goes straight on to its invoice.
  const [step, setStep] = useState(first)
  const onClose = () => {
    if (step !== first) redraw()
    close()
  }
  switch (step.kind) {
    case "call":
      return (
        <Popup title="Log call" description={step.todo ? `${step.name} · ${step.todo}` : step.name} stay="Call saved." onClose={onClose}>
          <CallForm enquiryId={step.enquiryId} taskId={step.taskId} />
        </Popup>
      )
    case "quote":
      return (
        <Popup title="Make quotation" description={step.name} size="lg" onClose={onClose}>
          <Loaded load={() => quotationDefaultsAction(step.enquiryId)}>{(d) => <QuotationForm enquiryId={step.enquiryId} defaults={d} />}</Loaded>
        </Popup>
      )
    case "send":
    case "accept":
      return (
        <Popup title="Did the client say yes?" description={`Quotation ${step.name}`} size="sm" stay={stay && "Work order created."} onClose={onClose}>
          <AcceptForm quotationId={step.quotationId} draft={step.kind === "accept" && step.draft} />
        </Popup>
      )
    case "start":
      return (
        <Popup title="Start this work?" description={step.name} size="sm" stay="Work started." onClose={onClose}>
          <ValidatedForm action={updateWorkAction} errorTitle="Work not started" className="grid gap-4">
            <input type="hidden" name="workOrderId" value={step.workId} />
            <input type="hidden" name="status" value="In Progress" />
            <p className="text-muted-foreground">The status changes to In Progress.</p>
            <SubmitButton>Start work</SubmitButton>
          </ValidatedForm>
        </Popup>
      )
    case "finish":
      return (
        <Popup
          key="finish"
          title="Is the work done?"
          description={step.name}
          stay="Work finished."
          onSaved={
            step.invoice
              ? () => {
                  toast.success("Work finished. Now the invoice.")
                  setStep({ kind: "invoice", workId: step.workId, name: step.name, start: false })
                }
              : undefined
          }
          onClose={onClose}
          size="sm"
        >
          <FinishForm workId={step.workId} invoice={step.invoice} />
        </Popup>
      )
    case "invoice":
      return (
        <Popup key="invoice" title="Create invoice" description={step.name} stay={stay && "Invoice created."} onClose={onClose}>
          <Loaded load={() => invoiceDefaultsAction(step.workId)}>{(d) => <InvoiceForm workId={step.workId} start={step.start} defaults={d} />}</Loaded>
        </Popup>
      )
    case "pay":
      return <PaymentPopup company={{ id: step.companyId, name: step.name }} invoiceId={step.invoiceId} name={step.name} onClose={onClose} />
  }
}

const OUTCOMES = FOLLOW_UP_OUTCOMES.map((value) => ({ value, label: value }))
const CLOSING = "Not Interested"

function CallForm({ enquiryId, taskId }: { enquiryId: string; taskId?: string }) {
  const save = useSubmissionKey(addFollowUpAction)
  const [day] = useState(() => today())
  return (
    <ValidatedForm action={save} errorTitle="Call not saved" className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
      <input type="hidden" name="enquiryId" value={enquiryId} />
      <input type="hidden" name="taskId" value={taskId ?? ""} />
      <FormDropToFill
        compact
        section="follow_up"
        className="sm:col-span-2"
        read={async ({ text }) => {
          const { values, check = [] } = await readFollowUp(text, day)
          const { date, ...rest } = values
          return { values: { ...rest, scheduledDate: date }, check: check.map((x) => (x === "date" ? "scheduledDate" : x)) }
        }}
      />
      <ChoiceField
        name="outcome"
        label="What happened?"
        required
        requiredMessage="Choose what happened."
        options={OUTCOMES}
        className="sm:col-span-2"
      />
      <TextareaField name="notes" label="What was said?" rows={2} maxLength={4000} className="sm:col-span-2" />
      <NextCall day={day} />
      <SubmitButton className="sm:col-span-2">Save call</SubmitButton>
    </ValidatedForm>
  )
}

function NextCall({ day }: { day: string }) {
  const outcome = useFormValue("outcome")
  return (
    <>
      {outcome !== CLOSING && (
        <>
          <DateField name="scheduledDate" label="Call again on" min={day} hint="Shows up in Due today on that day" />
          <TextField
            name="nextAction"
            label="What to do then"
            maxLength={500}
            // The server asks for it after "Callback Requested" only.
            required={outcome === "Callback Requested"}
            requiredMessage="Write what to do on the callback."
          />
        </>
      )}
      <FormMore title="Another day?" description="Only if the call was not today" names={[]} className="sm:col-span-2">
        <DateField name="actualDate" label="Date of the call" required defaultValue={day} max={day} />
      </FormMore>
    </>
  )
}

type Data<T extends (...args: never[]) => Promise<unknown>> = NonNullable<Extract<Awaited<ReturnType<T>>, { ok: true }> extends { data: infer D } ? D : never>

function QuotationForm({ enquiryId, defaults: d }: { enquiryId: string; defaults: Data<typeof quotationDefaultsAction> }) {
  const create = useSubmissionKey(createQuotationAction)
  return (
    <ValidatedForm action={create} errorTitle="Quotation not saved" className="grid gap-4">
      <input type="hidden" name="enquiryId" value={enquiryId} />
      <QuotationItemsEditor currency={d.currency} currencies={d.currencies} defaultDescription={d.item} />
      <FormMore title="More details" description="Dates, service, terms" names={["validUntil", "serviceTypeId", "description"]}>
        <DateField name="quoteDate" label="Quotation date" required defaultValue={d.today} />
        <DateField name="validUntil" label="Valid until" min={d.today} />
        <SelectField
          name="serviceTypeId"
          label="Service"
          options={[{ value: "", label: "Same as the enquiry" }, ...d.services.map((x) => ({ value: x.id, label: x.name }))]}
          placeholder="Same as the enquiry"
        />
        <TextareaField name="description" label="Scope and terms" maxLength={4000} rows={3} defaultValue={d.description} className="sm:col-span-2" />
      </FormMore>
      <SubmitButton>Save quotation</SubmitButton>
    </ValidatedForm>
  )
}

function AcceptForm({ quotationId, draft }: { quotationId: string; draft: boolean }) {
  return (
    <ValidatedForm
      action={async (form) => {
        const result = await decideQuotationFormAction(form)
        if (result && !result.error && result.redirectTo) quotationStatusChanged(quotationId, "Accepted")
        return result
      }}
      errorTitle="Quotation not accepted"
      className="grid gap-4"
    >
      <input type="hidden" name="quotationId" value={quotationId} />
      <input type="hidden" name="back" value="detail" />
      <input type="hidden" name="status" value="Accepted" />
      {draft && <input type="hidden" name="draft" value="yes" />}
      <p className="text-muted-foreground">
        The quotation is marked as accepted{draft ? " (and as sent)" : ""}, and its work order is made for you. This cannot be undone.
      </p>
      <SubmitButton>Yes, start the work order</SubmitButton>
    </ValidatedForm>
  )
}

function FinishForm({ workId, invoice }: { workId: string; invoice: boolean }) {
  const [day] = useState(() => today())
  return (
    <ValidatedForm action={updateWorkAction} errorTitle="Work not saved" className="grid gap-3">
      <input type="hidden" name="workOrderId" value={workId} />
      <input type="hidden" name="status" value="Completed" />
      <DateField name="actualEndDate" label="Finished on" required defaultValue={day} max={day} />
      <TextField name="note" label="Note" maxLength={2000} />
      <p className="text-body-sm text-muted-foreground">Finished work cannot be opened again.</p>
      <SubmitButton>{invoice ? "Done, now make the invoice" : "Work is done"}</SubmitButton>
    </ValidatedForm>
  )
}

const TERMS = [7, 15, 30]

function InvoiceForm({ workId, start, defaults: d }: { workId: string; start: boolean; defaults: Data<typeof invoiceDefaultsAction> }) {
  const create = useSubmissionKey(createInvoiceAction)
  const [due, setDue] = useState(d.dueDate)
  const amount = (Math.max(d.remainingMinor, 0) / 100).toFixed(2)
  return (
    <ValidatedForm action={create} errorTitle="Invoice not created" className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
      <input type="hidden" name="workOrderId" value={workId} />
      {start && <input type="hidden" name="start" value="yes" />}
      <FormDropToFill
        compact
        section="invoice"
        className="sm:col-span-2"
        read={({ text, picture }) => readInvoice(text, { picture })}
        replaceable={{ amount, invoiceNumber: d.number, invoiceDate: d.today, dueDate: due }}
      />
      <TextField
        name="amount"
        label={`Amount (${d.currency})`}
        required
        inputMode="decimal"
        allow={MONEY_TYPING}
        validate={(v) => (moneyNumber(v) > 0 ? null : "Enter an amount above 0.")}
        defaultValue={amount}
        hint={`${formatMinorAmount(d.remainingMinor, d.currency)} is still to be invoiced`}
      />
      <TextField name="invoiceNumber" label="Invoice number" required maxLength={80} defaultValue={d.number} hint="The next free number" />
      <DateField name="invoiceDate" label="Invoice date" required defaultValue={d.today} />
      <DateField key={due} name="dueDate" label="Pay by" defaultValue={due} />
      <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
        <span className="text-body-sm text-muted-foreground">Pay within</span>
        {TERMS.map((n) => (
          <Button key={n} size="xs" variant="outline" aria-pressed={due === addDays(d.today, n)} onClick={() => setDue(addDays(d.today, n))}>
            {n} days
          </Button>
        ))}
      </div>
      {start && <p className="text-body-sm text-muted-foreground sm:col-span-2">The work is marked as started too.</p>}
      <SubmitButton className="sm:col-span-2">Create invoice</SubmitButton>
    </ValidatedForm>
  )
}
