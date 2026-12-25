"use client"

import { useEffect, type ComponentProps } from "react"
import { Popup } from "@/components/business-development/popup"
import { FormDropToFill } from "@/components/drop-to-fill/form-drop-to-fill"
import { MonthInput } from "@/components/form/day-input"
import {
  ChoiceField,
  DateField,
  MONEY_TYPING,
  moneyNumber,
  SelectField,
  SubmitButton,
  TextareaField,
  TextField,
  useFormFill,
  useFormValue,
  ValidatedForm,
} from "@/components/form/form-kit"
import { FormMore } from "@/components/records/form-more"
import type { DropdownSearch } from "@/components/ui/app-dropdown"
import { formatDate, formatMonth, today as todayIs } from "@/lib/dates"
import { INCOME_STATUS_LABEL, INCOME_TYPE_LABEL, type IncomeType } from "@/lib/domain"
import { readIncome } from "@/lib/drop-to-fill/readers"
import { formatMoney, formatPct } from "@/lib/format"
import type { IncomeRow, TargetRow } from "./income-client"
import {
  openOption,
  type ConsultantBudgetRow,
  type ConsultantOption,
  type OpenIncome,
  type TargetProgressRow,
} from "./income-extras-client"

type Opened = { action: ComponentProps<typeof ValidatedForm>["action"]; onClose: () => void }

export function IncomeForm({
  record,
  types,
  currencies,
  consultants,
  nextId,
  action,
  onClose,
}: Opened & { record: IncomeRow | null; types: IncomeType[]; currencies: string[]; consultants: ConsultantOption[]; nextId: string }) {
  return (
    <Popup
      title={record ? "Edit income record" : "Add income record"}
      description={record ? "Payments already received are kept" : "Money you expect or have invoiced"}
      onSaved={onClose}
      onClose={onClose}
    >
      <ValidatedForm
        key={record?.id ?? "new"}
        action={action}
        errorTitle="Income record not saved"
        className="grid gap-x-4 gap-y-3 sm:grid-cols-2"
      >
        {!record && (
          <FormDropToFill
            compact
            section="income"
            className="sm:col-span-2"
            read={({ text, picture }) => readIncome(text, todayIs(), { picture })}
            replaceable={{ incomeDate: todayIs(), externalId: nextId, currency: currencies[0] }}
            choices={{ currency: currencies.map((c) => ({ value: c, label: c })) }}
          />
        )}
        <TextField
          name="amount"
          label="Total amount"
          inputMode="decimal"
          allow={MONEY_TYPING}
          validate={(v) => (moneyNumber(v) > 0 ? null : "Enter an amount above 0.")}
          required
          defaultValue={String(record?.amount ?? "")}
        />
        <DateField name="incomeDate" label="Income date" required defaultValue={record?.incomeDate ?? todayIs()} />
        {types.length > 1 ? (
          <SelectField
            name="incomeType"
            label="Type"
            options={types.map((t) => ({ value: t, label: INCOME_TYPE_LABEL[t] }))}
            defaultValue={record?.type ?? types[0]}
          />
        ) : (
          <input type="hidden" name="incomeType" value={record?.type ?? types[0]} />
        )}
        <SelectField
          name="status"
          label="Status"
          options={Object.entries(INCOME_STATUS_LABEL).map(([value, label]) => ({ value, label }))}
          defaultValue={record?.status ?? "proposed"}
        />
        <FormMore
          title="More details"
          description="Record ID, invoice date, candidate or employer, consultant, notes"
          names={["invoiceDate", "relatedExternalId", "consultantId", "notes"]}
          defaultOpen={!!record || !nextId}
          className="sm:col-span-2"
        >
          <TextField name="externalId" label="Record ID" required maxLength={180} defaultValue={record?.externalId ?? nextId} />
          <SelectField
            name="currency"
            label="Currency"
            options={currencies.map((value) => ({ value, label: value }))}
            defaultValue={record?.currency ?? currencies[0]}
          />
          <DateField name="invoiceDate" label="Invoice date" defaultValue={record?.invoiceDate ?? ""} />
          <TextField name="relatedExternalId" label="Related candidate/employer ID" maxLength={180} defaultValue={record?.related ?? ""} />
          <SelectField
            name="consultantId"
            label="Consultant (HR service income only)"
            options={[{ value: "", label: "No consultant assigned" }, ...consultants.map((c) => ({ value: c.id, label: c.name }))]}
            defaultValue={record?.consultantId ?? ""}
            className="sm:col-span-2"
          />
          <TextareaField name="notes" label="Notes" maxLength={4000} defaultValue={record?.notes ?? ""} className="sm:col-span-2" />
        </FormMore>
        <SubmitButton className="sm:col-span-2">{record ? "Save changes" : "Add income"}</SubmitButton>
      </ValidatedForm>
    </Popup>
  )
}

const PERIODS = [
  { value: "month", label: "Month" },
  { value: "quarter", label: "Quarter (financial year)" },
  { value: "year", label: "Financial year" },
]

export function GoalForm({
  editing,
  types,
  currencies,
  today,
  action,
  onClose,
}: Opened & { editing: TargetRow | null; types: (IncomeType | "all")[]; currencies: string[]; today?: string }) {
  return (
    <Popup
      title={editing ? "Edit goal" : "Set a goal"}
      description={editing ? undefined : "A goal that exists for the same period, type and currency is replaced"}
      onSaved={onClose}
      onClose={onClose}
    >
      <ValidatedForm key={editing?.id ?? "new"} action={action} errorTitle="Goal not saved" className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
        <TextField
          name="targetAmount"
          label="Goal amount"
          required
          inputMode="decimal"
          allow={MONEY_TYPING}
          validate={(v) => (moneyNumber(v) > 0 ? null : "Enter a goal amount above 0. To remove a goal, delete it.")}
          defaultValue={editing ? String(editing.amount) : ""}
        />
        <SelectField
          name="incomeType"
          label="Income type"
          options={types.map((t) => ({ value: t, label: INCOME_TYPE_LABEL[t] }))}
          defaultValue={editing?.incomeType ?? types[0]}
        />
        <ChoiceField
          name="periodType"
          label="For a"
          options={PERIODS}
          defaultValue={editing?.periodType ?? "month"}
          className="sm:col-span-2"
        />
        <DateField name="periodStart" label="Any date in the period" required defaultValue={editing?.periodStart ?? today ?? ""} />
        <SelectField
          name="currency"
          label="Currency"
          options={currencies.map((value) => ({ value, label: value }))}
          defaultValue={editing?.currency ?? currencies[0]}
        />
        <TextareaField name="notes" label="Notes (optional)" rows={2} defaultValue={editing?.notes ?? ""} className="sm:col-span-2" />
        <SubmitButton className="sm:col-span-2">{editing ? "Save changes" : "Save goal"}</SubmitButton>
      </ValidatedForm>
    </Popup>
  )
}

export function NoIncomeYet({ onClose }: { onClose: () => void }) {
  return (
    <Popup title="Add money" onClose={onClose}>
      <p className="text-body-sm">
        Nobody owes money here right now. First press <b>Add income record</b> in the list, then come back and add the money you got.
      </p>
    </Popup>
  )
}

export function PaymentForm({
  entries,
  search,
  today,
  action,
  onClose,
}: Opened & { entries: OpenIncome[]; search?: DropdownSearch; today: string }) {
  return (
    <Popup title="Add money" description="Money you got for an income record" onSaved={onClose} onClose={onClose}>
      <ValidatedForm action={action} errorTitle="Payment not saved" className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
        <PaymentFields entries={entries} search={search} today={today} />
        <SubmitButton className="sm:col-span-2">Save payment</SubmitButton>
      </ValidatedForm>
    </Popup>
  )
}

const dueOn = (e: OpenIncome) => Math.max(Math.round((e.amount - e.paid) * 100) / 100, 0)

function PaymentFields({ entries, search, today }: { entries: OpenIncome[]; search?: DropdownSearch; today: string }) {
  const fill = useFormFill()
  const only = entries.length === 1 ? entries[0] : undefined
  const chosen = useFormValue("incomeEntryId")
  const picked = entries.find((e) => e.id === chosen)
  const due = picked ? dueOn(picked) : 0
  const id = picked?.id
  // Usually the whole amount was paid, so it is filled in.
  useEffect(() => {
    if (id) fill({ amount: due.toFixed(2) })
  }, [id, due, fill])
  return (
    <>
      <SelectField
        name="incomeEntryId"
        label="Which income?"
        required
        placeholder="Choose a record"
        options={entries.map(openOption)}
        search={search}
        defaultValue={only?.id ?? ""}
        className="sm:col-span-2"
      />
      <TextField
        name="amount"
        label={`Amount received${picked ? ` (${picked.currency})` : ""}`}
        required
        inputMode="decimal"
        allow={MONEY_TYPING}
        validate={(v) =>
          moneyNumber(v) > 0
            ? picked && moneyNumber(v) > due
              ? `Only ${formatMoney(due, picked.currency)} is still due.`
              : null
            : "Enter an amount above 0."
        }
        hint={picked ? `Still due: ${formatMoney(due, picked.currency)}` : undefined}
      />
      <DateField name="paymentDate" label="Received on" required max={today} defaultValue={today} />
      <TextField name="reference" label="Reference (receipt, UTR)" maxLength={180} className="sm:col-span-2" />
    </>
  )
}

export function ReasonsForm({ edit, action, onClose }: Opened & { edit: TargetProgressRow }) {
  return (
    <Popup
      title="Reason and suggestion"
      description={`${edit.incomeLabel} · ${edit.periodType === "month" ? formatMonth(edit.periodStart) : formatDate(edit.periodStart)} · ${formatPct(edit.achievement)} achieved`}
      onSaved={onClose}
      onClose={onClose}
    >
      <ValidatedForm action={action} errorTitle="Not saved" className="grid gap-4">
        <TextareaField name="reason" label="Why was the goal not reached?" rows={3} maxLength={2000} defaultValue={edit.reason ?? ""} />
        <TextareaField name="suggestion" label="What could help?" rows={3} maxLength={2000} defaultValue={edit.suggestion ?? ""} />
        <SubmitButton>Save</SubmitButton>
      </ValidatedForm>
    </Popup>
  )
}

export function ConsultantForm({
  edit,
  consultants,
  currencies,
  defaultMonth,
  action,
  onClose,
}: Opened & { edit: ConsultantBudgetRow | null; consultants: ConsultantOption[]; currencies: string[]; defaultMonth: string }) {
  return (
    <Popup
      title={edit ? "Edit consultant entry" : "Consultant budget and feedback"}
      description="One entry per consultant, month and currency. Saving again replaces it"
      onSaved={onClose}
      onClose={onClose}
    >
      <ValidatedForm key={edit?.id ?? "new"} action={action} errorTitle="Not saved" className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
        <SelectField
          name="consultantId"
          label="Consultant"
          required
          placeholder="Choose a user"
          defaultValue={edit?.consultantId ?? ""}
          options={consultants.map((c) => ({ value: c.id, label: c.name }))}
          className="sm:col-span-2"
        />
        <label className="grid content-start gap-1.5 text-label">
          Month
          <MonthInput name="month" required defaultValue={edit?.periodStart.slice(0, 7) ?? defaultMonth} />
        </label>
        <SelectField
          name="currency"
          label="Currency"
          defaultValue={edit?.currency ?? currencies[0]}
          options={currencies.map((c) => ({ value: c, label: c }))}
        />
        <TextField
          name="budgetAmount"
          label="Budget estimate (optional)"
          inputMode="decimal"
          allow={MONEY_TYPING}
          validate={(v) => (!v || moneyNumber(v) >= 0 ? null : "Enter 0 or more.")}
          defaultValue={edit?.budget === null || edit?.budget === undefined ? "" : String(edit.budget)}
          className="sm:col-span-2"
        />
        <TextareaField
          name="feedback"
          label="Feedback from the consultant"
          rows={3}
          maxLength={4000}
          defaultValue={edit?.feedback ?? ""}
          className="sm:col-span-2"
        />
        <TextareaField
          name="suggestions"
          label="Anything to improve?"
          rows={3}
          maxLength={4000}
          defaultValue={edit?.suggestions ?? ""}
          className="sm:col-span-2"
        />
        <SubmitButton className="sm:col-span-2">Save</SubmitButton>
      </ValidatedForm>
    </Popup>
  )
}
