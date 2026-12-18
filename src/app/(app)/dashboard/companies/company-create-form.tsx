"use client"

import {
  CheckboxField,
  SubmitButton,
  TextField,
  TextareaField,
  ValidatedForm,
  useFormValues,
  useServerError,
  validators,
} from "@/components/form/form-kit"
import { BD_PHONE_TYPING, bdPhoneProblem } from "@/lib/phone"
import { MailIcon, PhoneIcon } from "lucide-react"
import { createCompanyAction } from "../business-development/actions"
import { buttonClass } from "@/components/business-development/shared"

export function CompanyCreateForm({ initial }: { initial: Record<string, string> }) {
  return (
    <ValidatedForm action={createCompanyAction} errorTitle="Company not saved" className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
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
      <DuplicateConfirm />
      <SubmitButton className={`${buttonClass} sm:col-span-2`}>Create company</SubmitButton>
    </ValidatedForm>
  )
}

function DuplicateConfirm() {
  const flagged = useServerError("confirmDuplicate")
  const v = useFormValues()
  if (!flagged) return null
  return (
    <div className="sm:col-span-2" key={`${v.name}|${v.phone}|${v.email}`}>
      <CheckboxField name="confirmDuplicate" highlight>
        This is a different company — create it anyway
      </CheckboxField>
    </div>
  )
}
