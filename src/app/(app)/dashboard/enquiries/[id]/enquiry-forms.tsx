"use client"

import { DateField, SelectField, SubmitButton, TextareaField, TextField, ValidatedForm, validators } from "@/components/form/form-kit"
import { PHONE_TYPING, phoneProblem } from "@/lib/phone"
import { FOLLOW_UP_OUTCOMES, ENQUIRY_STATUSES } from "@/lib/business-development/rules"
import { MailIcon, PhoneIcon } from "lucide-react"
import { QuotationItemsEditor } from "@/components/business-development/quotation-items"
import { addFollowUpAction, createQuotationAction, reopenEnquiryAction, updateEnquiryAction } from "../../business-development/actions"
import { buttonClass } from "@/components/business-development/shared"
import { useSubmissionKey } from "@/components/form/submission-key"

type Item = { id: string | number; name: string }
type Enquiry = {
  id: string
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

export function CompleteTaskForm({ enquiryId, taskId, today }: { enquiryId: string; taskId: string; today: string }) {
  const addFollowUp = useSubmissionKey(addFollowUpAction)
  return (
    <ValidatedForm action={addFollowUp} errorTitle="Follow-up not saved" className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
      <input type="hidden" name="enquiryId" value={enquiryId} />
      <input type="hidden" name="taskId" value={taskId} />
      <input type="hidden" name="actualDate" value={today} />
      <SelectField name="outcome" label="Task outcome" required options={FOLLOW_UP_OUTCOMES.map((value) => ({ value, label: value }))} />
      <SubmitButton className={buttonClass}>Complete follow-up</SubmitButton>
    </ValidatedForm>
  )
}

export function FollowUpForm({ enquiryId, today }: { enquiryId: string; today: string }) {
  const addFollowUp = useSubmissionKey(addFollowUpAction)
  return (
    // Saving returns to this same page: the form is emptied, so a second press cannot record the same attempt again.
    <ValidatedForm action={addFollowUp} resetOnSuccess errorTitle="Follow-up not saved" className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
      <input type="hidden" name="enquiryId" value={enquiryId} />
      <DateField name="actualDate" label="Actual date" required defaultValue={today} max={today} />
      <SelectField name="outcome" label="Outcome" required options={FOLLOW_UP_OUTCOMES.map((value) => ({ value, label: value }))} />
      <TextField name="nextAction" label="Next action" maxLength={500} />
      <DateField name="scheduledDate" label="Schedule next action" min={today} />
      <TextareaField name="notes" label="Notes" maxLength={4000} className="sm:col-span-2" />
      <SubmitButton className="sm:col-span-2">Save follow-up</SubmitButton>
    </ValidatedForm>
  )
}

export function CreateQuotationForm({
  enquiryId,
  today,
  services,
  currency,
  currencies,
  description,
}: {
  enquiryId: string
  today: string
  services: Item[]
  currency: string
  currencies: string[]
  description: string
}) {
  const createQuotation = useSubmissionKey(createQuotationAction)
  return (
    <ValidatedForm action={createQuotation} errorTitle="Quotation not saved" className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
      <input type="hidden" name="enquiryId" value={enquiryId} />
      <DateField name="quoteDate" label="Quote date" required defaultValue={today} />
      <DateField name="validUntil" label="Valid until" min={today} />
      <SelectField
        name="serviceTypeId"
        label="Service"
        options={[{ value: "", label: "Use enquiry service" }, ...services.map((x) => ({ value: String(x.id), label: x.name }))]}
        placeholder="Use enquiry service"
      />
      <TextareaField name="description" label="Scope / terms" maxLength={4000} defaultValue={description} className="sm:col-span-2" />
      <div className="sm:col-span-2">
        <QuotationItemsEditor currency={currency} currencies={currencies} defaultDescription={description} />
      </div>
      <SubmitButton className="sm:col-span-2">Save draft quotation</SubmitButton>
    </ValidatedForm>
  )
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
    <ValidatedForm action={updateEnquiryAction} errorTitle="Enquiry not saved" className="mt-3 grid gap-x-4 gap-y-3 sm:grid-cols-2">
      <input type="hidden" name="enquiryId" value={enquiry.id} />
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
          <TextField name="reason" label="Reason (required for a manual status change)" maxLength={500} />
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
      <TextareaField name="reason" label="Reason" required rows={4} className="sm:col-span-2" />
      <SubmitButton className="sm:col-span-2">Reopen with audit</SubmitButton>
    </ValidatedForm>
  )
}
