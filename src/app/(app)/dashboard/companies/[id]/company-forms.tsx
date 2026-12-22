"use client"

import { DateField, SelectField, SubmitButton, TextareaField, TextField, ValidatedForm, validators } from "@/components/form/form-kit"
import { BD_PHONE_TYPING, bdPhoneProblem } from "@/lib/phone"
import { MailIcon, PhoneIcon } from "lucide-react"
import { createEnquiryAction, updateCompanyAction } from "../../business-development/actions"
import { useSubmissionKey } from "@/components/form/submission-key"

type Item = { id: string | number; name: string }
type Company = {
  id: string
  name: string
  industry: string | null
  contact: string | null
  phone: string | null
  email: string | null
  address: string | null
  notes: string | null
}

export function CompanyForms({
  company,
  services,
  sources,
  employees,
  today,
}: {
  company: Company
  services: Item[]
  sources: Item[]
  employees: Item[]
  today: string
}) {
  const createEnquiry = useSubmissionKey(createEnquiryAction)
  return (
    <>
      <ValidatedForm action={createEnquiry} errorTitle="Enquiry not saved" className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
        <input type="hidden" name="companyId" value={company.id} />
        <DateField name="enquiryDate" label="Enquiry date" required defaultValue={today} max={today} />
        <TextField name="contact" label="Contact" defaultValue={company.contact ?? ""} />
        <TextField
          name="phone"
          label="Phone"
          type="tel"
          inputMode="tel"
          allow={BD_PHONE_TYPING}
          validate={bdPhoneProblem}
          maxLength={40}
          icon={PhoneIcon}
          defaultValue={company.phone ?? ""}
        />
        <TextField
          name="email"
          label="Email"
          type="email"
          inputMode="email"
          validate={validators.email}
          icon={MailIcon}
          defaultValue={company.email ?? ""}
        />
        <SelectField
          name="leadSourceId"
          label="Lead source"
          options={sources.map((x) => ({ value: String(x.id), label: x.name }))}
          placeholder="Choose source"
        />
        <SelectField
          name="serviceTypeId"
          label="Service type"
          options={services.map((x) => ({ value: String(x.id), label: x.name }))}
          placeholder="Choose service"
        />
        <TextareaField name="description" label="Description" required maxLength={4000} rows={4} className="sm:col-span-2" />
        <SelectField
          name="assigneeId"
          label="Assign to employee"
          options={[{ value: "", label: "Unassigned" }, ...employees.map((x) => ({ value: String(x.id), label: x.name }))]}
          placeholder="Unassigned"
        />
        <SelectField
          name="priority"
          label="Priority"
          options={["normal", "high", "low"].map((value) => ({ value, label: value }))}
          defaultValue="normal"
        />
        <TextareaField name="notes" label="Notes" maxLength={4000} className="sm:col-span-2" />
        <SubmitButton className="sm:col-span-2">Create enquiry</SubmitButton>
      </ValidatedForm>
      <details>
        <summary className="cursor-pointer text-sm font-medium text-primary">Edit company information</summary>
        <ValidatedForm action={updateCompanyAction} errorTitle="Company not saved" className="mt-3 grid gap-x-4 gap-y-3 sm:grid-cols-2">
          <input type="hidden" name="companyId" value={company.id} />
          <TextField
            name="name"
            label="Company name"
            required
            maxLength={180}
            defaultValue={company.name}
            autoFocus
            className="sm:col-span-2"
          />
          <TextField name="industry" label="Industry" maxLength={120} defaultValue={company.industry ?? ""} />
          <TextField name="contact" label="Contact person" maxLength={180} defaultValue={company.contact ?? ""} />
          <TextField
            name="phone"
            label="Phone"
            type="tel"
            inputMode="tel"
            allow={BD_PHONE_TYPING}
            validate={bdPhoneProblem}
            icon={PhoneIcon}
            maxLength={40}
            defaultValue={company.phone ?? ""}
          />
          <TextField
            name="email"
            label="Email"
            type="email"
            inputMode="email"
            validate={validators.email}
            icon={MailIcon}
            maxLength={180}
            defaultValue={company.email ?? ""}
          />
          <TextField name="address" label="Address" maxLength={600} defaultValue={company.address ?? ""} className="sm:col-span-2" />
          <TextareaField name="notes" label="Notes" maxLength={4000} defaultValue={company.notes ?? ""} className="sm:col-span-2" />
          <SubmitButton className="sm:col-span-2">Save company</SubmitButton>
        </ValidatedForm>
      </details>
    </>
  )
}
