"use client"

import { SelectField, SubmitButton, TextareaField, TextField, ValidatedForm, validators } from "@/components/form/form-kit"
import { PHONE_TYPING, phoneProblem } from "@/lib/phone"
import { ENQUIRY_STATUSES } from "@/lib/business-development/rules"
import { MailIcon, PhoneIcon } from "lucide-react"
import { reopenEnquiryAction, updateEnquiryAction } from "../../business-development/actions"
import { VersionInput } from "@/components/business-development/version-input"

type Item = { id: string | number; name: string }
type Enquiry = {
  id: string
  updatedAt: Date
  contact: string | null
  phone: string | null
  email: string | null
  leadSourceId: string | number | null
  serviceTypeId: string | number | null
  description: string | null
  status: string
  assigneeId: string | null
  priority: string
  notes: string | null
}

export function EditEnquiryForm({
  enquiry,
  staff,
  employees,
  sources,
  services,
}: {
  enquiry: Enquiry
  staff: boolean
  employees: Item[]
  sources: Item[]
  services: Item[]
}) {
  return (
    <ValidatedForm action={updateEnquiryAction} errorTitle="Enquiry not saved" className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
      <input type="hidden" name="enquiryId" value={enquiry.id} />
      <VersionInput value={enquiry.updatedAt} />
      {staff && (
        <>
          <SelectField
            name="assigneeId"
            label="Assign to employee"
            options={[{ value: "", label: "Unassigned" }, ...employees.map((x) => ({ value: String(x.id), label: x.name }))]}
            defaultValue={enquiry.assigneeId ?? ""}
          />
          <TextField name="contact" label="Contact" maxLength={180} defaultValue={enquiry.contact ?? ""} />
          <TextField
            name="phone"
            label="Phone"
            type="tel"
            inputMode="tel"
            allow={PHONE_TYPING}
            validate={(v) => phoneProblem(v)}
            icon={PhoneIcon}
            maxLength={80}
            defaultValue={enquiry.phone ?? ""}
          />
          <TextField
            name="email"
            label="Email"
            type="email"
            inputMode="email"
            validate={validators.email}
            icon={MailIcon}
            maxLength={180}
            defaultValue={enquiry.email ?? ""}
          />
          <SelectField
            name="leadSourceId"
            label="Lead source"
            options={[{ value: "", label: "None" }, ...sources.map((x) => ({ value: String(x.id), label: x.name }))]}
            defaultValue={enquiry.leadSourceId ? String(enquiry.leadSourceId) : ""}
          />
          <SelectField
            name="serviceTypeId"
            label="Service type"
            options={[{ value: "", label: "None" }, ...services.map((x) => ({ value: String(x.id), label: x.name }))]}
            defaultValue={enquiry.serviceTypeId ? String(enquiry.serviceTypeId) : ""}
          />
          <TextareaField
            name="description"
            label="Description"
            required
            maxLength={4000}
            defaultValue={enquiry.description ?? ""}
            className="sm:col-span-2"
          />
          {!["Quoted", "Work Confirmed", "Closed - No Response"].includes(enquiry.status) && (
            <SelectField
              name="status"
              label="Status"
              options={ENQUIRY_STATUSES.filter((x) => ["New", "Follow-up Required", "Interested", "Not Interested"].includes(x)).map(
                (value) => ({ value, label: value }),
              )}
              defaultValue={enquiry.status}
            />
          )}
          <TextField name="reason" label="Reason (only for a new status)" maxLength={500} />
        </>
      )}
      <SelectField
        name="priority"
        label="Priority"
        options={["normal", "high", "low"].map((value) => ({ value, label: value }))}
        defaultValue={enquiry.priority}
      />
      <TextareaField name="notes" label="Notes" maxLength={4000} defaultValue={enquiry.notes ?? ""} className="sm:col-span-2" />
      <SubmitButton className="sm:col-span-2">Save enquiry</SubmitButton>
    </ValidatedForm>
  )
}

export function ReopenEnquiryForm({ enquiryId }: { enquiryId: string }) {
  return (
    <ValidatedForm action={reopenEnquiryAction} errorTitle="Enquiry not reopened" className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
      <input type="hidden" name="enquiryId" value={enquiryId} />
      <TextareaField name="reason" label="Why?" required rows={3} className="sm:col-span-2" />
      <SubmitButton className="sm:col-span-2">Reopen enquiry</SubmitButton>
    </ValidatedForm>
  )
}
