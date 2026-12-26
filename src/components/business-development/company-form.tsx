"use client"

import { MailIcon, PhoneIcon } from "lucide-react"
import { createCompanyAction, updateCompanyAction } from "@/app/(app)/dashboard/business-development/actions"
import { FormDropToFill } from "@/components/drop-to-fill/form-drop-to-fill"
import { DuplicateConfirmField, SubmitButton, TextareaField, TextField, ValidatedForm, validators } from "@/components/form/form-kit"
import { useSubmissionKey } from "@/components/form/submission-key"
import { FormMore } from "@/components/records/form-more"
import { readCompany } from "@/lib/drop-to-fill/readers"
import { BD_PHONE_TYPING, bdPhoneProblem } from "@/lib/phone"
import { VersionInput } from "./version-input"

export type CompanyValues = { id: string; updatedAt: Date } & Record<"name" | "industry" | "contact" | "phone" | "email" | "address" | "notes", string | null>

/** A new company, or the details of one that exists. */
export function CompanyForm({ company }: { company?: CompanyValues }) {
  const create = useSubmissionKey(createCompanyAction)
  return (
    <ValidatedForm action={company ? updateCompanyAction : create} errorTitle="Company not saved" className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
      {company && <input type="hidden" name="companyId" value={company.id} />}
      {company && <VersionInput value={company.updatedAt} />}
      {!company && <FormDropToFill compact section="company" read={({ text }) => readCompany(text)} className="sm:col-span-2" />}
      <TextField name="name" label="Company name" required maxLength={180} defaultValue={company?.name ?? ""} autoFocus className="sm:col-span-2" />
      <TextField name="contact" label="Contact person" maxLength={180} defaultValue={company?.contact ?? ""} />
      <TextField
        name="phone"
        label="Phone"
        type="tel"
        inputMode="tel"
        allow={BD_PHONE_TYPING}
        validate={bdPhoneProblem}
        icon={PhoneIcon}
        maxLength={40}
        defaultValue={company?.phone ?? ""}
      />
      <FormMore
        title="More details"
        description="Email, industry, address, notes"
        names={["email", "industry", "address", "notes"]}
        defaultOpen={!!company}
        className="sm:col-span-2"
      >
        <TextField
          name="email"
          label="Email"
          type="email"
          inputMode="email"
          validate={validators.email}
          icon={MailIcon}
          maxLength={180}
          defaultValue={company?.email ?? ""}
        />
        <TextField name="industry" label="Industry" maxLength={120} defaultValue={company?.industry ?? ""} />
        <TextField name="address" label="Address" maxLength={600} defaultValue={company?.address ?? ""} className="sm:col-span-2" />
        <TextareaField name="notes" label="Notes" rows={3} maxLength={4000} defaultValue={company?.notes ?? ""} className="sm:col-span-2" />
      </FormMore>
      {!company && <DuplicateConfirmField className="sm:col-span-2">This is a different company — create it anyway</DuplicateConfirmField>}
      <SubmitButton className="sm:col-span-2">Save company</SubmitButton>
    </ValidatedForm>
  )
}
