"use client"

import { useState } from "react"
import { DateField, SelectField, SubmitButton, TextareaField, TextField, useFormValue, ValidatedForm } from "@/components/form/form-kit"
import { WORK_STATUSES } from "@/lib/business-development/rules"
import { today } from "@/lib/dates"
import { addWorkNoteAction, updateWorkAction, updateWorkOrderAction } from "../../business-development/actions"
import { VersionInput } from "@/components/business-development/version-input"

type Employee = { id: string; name: string }

export function WorkStatusForm({ id, status }: { id: string; status: string }) {
  return (
    <ValidatedForm action={updateWorkAction} errorTitle="Work status not saved" className="grid gap-4">
      <input type="hidden" name="workOrderId" value={id} />
      <SelectField name="status" label="Status" options={WORK_STATUSES.map((value) => ({ value, label: value }))} defaultValue={status} />
      <EndDate />
      <TextField name="note" label="Note (optional)" maxLength={2000} />
      <SubmitButton>Save status</SubmitButton>
    </ValidatedForm>
  )
}

function EndDate() {
  const [day] = useState(() => today())
  return useFormValue("status") === "Completed" && <DateField name="actualEndDate" label="Finished on" required defaultValue={day} max={day} />
}

export function WorkNoteForm({ id }: { id: string }) {
  return (
    <ValidatedForm action={addWorkNoteAction} errorTitle="Progress note not saved" className="grid gap-4">
      <input type="hidden" name="workOrderId" value={id} />
      <TextField name="note" label="What was done?" required maxLength={2000} />
      <SubmitButton>Add note</SubmitButton>
    </ValidatedForm>
  )
}

export function WorkOrderEditForm({
  work,
  employees,
}: {
  work: { id: string; updatedAt: Date; assigneeId: string | null; startDate: string | null; expectedEndDate: string | null; description: string | null }
  employees: Employee[]
}) {
  return (
    <ValidatedForm action={updateWorkOrderAction} errorTitle="Work order not saved" className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
      <input type="hidden" name="workOrderId" value={work.id} />
      <VersionInput value={work.updatedAt} />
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
      <SubmitButton className="sm:col-span-2">Save work order</SubmitButton>
    </ValidatedForm>
  )
}
