"use client"

import { DuplicateConfirmField, SubmitButton, TextField, TextareaField, ValidatedForm, validators } from "@/components/form/form-kit"
import { BD_PHONE_TYPING, bdPhoneProblem } from "@/lib/phone"
import { MailIcon, PhoneIcon } from "lucide-react"
import { useSubmissionKey } from "@/components/form/submission-key"
import { createCompanyAction } from "../business-development/actions"
import { buttonClass } from "@/components/business-development/shared"

export function CompanyCreateForm({ initial }: { initial: Record<string, string> }) {
  const createCompany = useSubmissionKey(createCompanyAction)
  return (
    <ValidatedForm action={createCompany} errorTitle="Company not saved" className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
      <TextField
        name="name"
        label="Company name"
        required
        maxLength={180}
        defaultValue={initial.name}
        autoFocus
        className="sm:col-span-2"
      />
      <TextField name="industry" label="Industry" maxLength={120} defaultValue={initial.industry} />
      <TextField name="contact" label="Contact person" maxLength={180} defaultValue={initial.contact} />
      <TextField
        name="phone"
        label="Phone"
        type="tel"
        inputMode="tel"
        allow={BD_PHONE_TYPING}
        validate={bdPhoneProblem}
        icon={PhoneIcon}
        maxLength={40}
        defaultValue={initial.phone}
      />
      <TextField
        name="email"
        label="Email"
        type="email"
        inputMode="email"
        validate={validators.email}
        icon={MailIcon}
        maxLength={180}
        defaultValue={initial.email}
      />
      <TextField name="address" label="Address" maxLength={600} defaultValue={initial.address} className="sm:col-span-2" />
      <TextareaField name="notes" label="Notes" maxLength={4000} defaultValue={initial.notes} className="sm:col-span-2" />
      <DuplicateConfirmField className="sm:col-span-2">This is a different company — create it anyway</DuplicateConfirmField>
      <SubmitButton className={`${buttonClass} sm:col-span-2`}>Create company</SubmitButton>
    </ValidatedForm>
  )
}
