"use client"

import {
  DateField,
  SelectField,
  SubmitButton,
  TextareaField,
  TextField,
  ValidatedForm,
  MONEY_TYPING,
  moneyNumber,
} from "@/components/form/form-kit"
import { WORK_STATUSES } from "@/lib/business-development/rules"
import { addWorkNoteAction, createInvoiceAction, updateWorkAction, updateWorkOrderAction } from "../../business-development/actions"
import { useWorkStatus } from "./live-status"
import { buttonClass } from "@/components/business-development/shared"
import { useSubmissionKey } from "@/components/form/submission-key"

type Employee = { id: string; name: string }

export function WorkStatusForm({ id, status, today }: { id: string; status: string; today: string }) {
  const header = useWorkStatus()
  async function save(form: FormData) {
    const result = await updateWorkAction(form)
    if (!result?.error) header?.saved(String(form.get("status") ?? status))
    return result
  }
  return (
    <ValidatedForm action={save} errorTitle="Work status not saved" className="mt-5 grid gap-x-4 gap-y-3 sm:grid-cols-2">
      <input type="hidden" name="workOrderId" value={id} />
      <SelectField
        name="status"
        label="Set status"
        options={WORK_STATUSES.map((value) => ({ value, label: value }))}
        defaultValue={status}
      />
      <DateField name="actualEndDate" label="Actual end date (when completing)" max={today} />
      <TextField name="note" label="Note (optional)" maxLength={2000} className="sm:col-span-2" />
      <SubmitButton className={`${buttonClass} sm:col-span-2`}>Save status</SubmitButton>
    </ValidatedForm>
  )
}

export function WorkNoteForm({ id }: { id: string }) {
  return (
    <ValidatedForm
      action={addWorkNoteAction}
      resetOnSuccess
      errorTitle="Progress note not saved"
      className="mb-4 grid gap-x-4 gap-y-3 sm:grid-cols-2"
    >
      <input type="hidden" name="workOrderId" value={id} />
      <TextField name="note" label="Progress note" required maxLength={2000} className="sm:col-span-2" />
      <SubmitButton className="sm:col-span-2">Add note</SubmitButton>
    </ValidatedForm>
  )
}

export function WorkOrderEditForm({
  work,
  employees,
}: {
  work: { id: string; assigneeId: string | null; startDate: string | null; expectedEndDate: string | null; description: string | null }
  employees: Employee[]
}) {
  return (
    <details>
      <summary className="cursor-pointer text-sm font-medium text-primary">Assignment and schedule</summary>
      <ValidatedForm action={updateWorkOrderAction} errorTitle="Work order not saved" className="mt-3 grid gap-x-4 gap-y-3 sm:grid-cols-2">
        <input type="hidden" name="workOrderId" value={work.id} />
        <SelectField
          name="assigneeId"
          label="Assign to employee"
          options={[{ value: "", label: "Unassigned" }, ...employees.map((x) => ({ value: x.id, label: x.name }))]}
          defaultValue={work.assigneeId ?? ""}
          className="sm:col-span-2"
        />
        <DateField name="startDate" label="Start date" defaultValue={work.startDate ?? ""} />
        <DateField name="expectedEndDate" label="Expected end" defaultValue={work.expectedEndDate ?? ""} />
        <TextareaField
          name="description"
          label="Description"
          maxLength={4000}
          defaultValue={work.description ?? ""}
          className="sm:col-span-2"
        />
        <SubmitButton className={`${buttonClass} sm:col-span-2`}>Save work order</SubmitButton>
      </ValidatedForm>
    </details>
  )
}

export function CreateInvoiceForm({
  workOrderId,
  today,
  remaining,
  currency,
}: {
  workOrderId: string
  today: string
  remaining: string
  currency: string
}) {
  const createInvoice = useSubmissionKey(createInvoiceAction)
  return (
    <ValidatedForm action={createInvoice} errorTitle="Invoice not created" className="mt-5 grid gap-x-4 gap-y-3 sm:grid-cols-2">
      <input type="hidden" name="workOrderId" value={workOrderId} />
      <TextField name="invoiceNumber" label="Invoice number" required maxLength={80} />
      <DateField name="invoiceDate" label="Invoice date" required defaultValue={today} />
      <DateField name="dueDate" label="Due date" />
      <TextField
        name="amount"
        label={`Amount (blank invoices remaining ${remaining})`}
        inputMode="decimal"
        allow={MONEY_TYPING}
        validate={(v) => (!v || moneyNumber(v) > 0 ? null : "Enter an amount above 0.")}
        placeholder="Remaining amount"
        hint={`Currency: ${currency}`}
      />
      <SubmitButton className={`${buttonClass} sm:col-span-2`}>Issue invoice</SubmitButton>
    </ValidatedForm>
  )
}
