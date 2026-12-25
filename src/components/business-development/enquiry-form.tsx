"use client"

import { useState } from "react"
import { MailIcon, PhoneIcon } from "lucide-react"
import {
  createEnquiryForCompanyAction,
  enquiryDefaultsAction,
} from "@/app/(app)/dashboard/business-development/flow-actions"
import { FormDropToFill } from "@/components/drop-to-fill/form-drop-to-fill"
import {
  DateField,
  DuplicateConfirmField,
  SelectField,
  SubmitButton,
  TextareaField,
  TextField,
  useFormFill,
  useFormValues,
  ValidatedForm,
  validators,
  type FormValues,
} from "@/components/form/form-kit"
import { useSubmissionKey } from "@/components/form/submission-key"
import { FormMore } from "@/components/records/form-more"
import type { CompanyChoice } from "@/lib/business-development/flow"
import { readEnquiry } from "@/lib/drop-to-fill/readers"
import { BD_PHONE_TYPING, bdPhoneProblem } from "@/lib/phone"
import { CompanyField } from "./company-field"
import { Loaded, Popup } from "./popup"

type Defaults = Extract<Awaited<ReturnType<typeof enquiryDefaultsAction>>, { ok: true }>["data"]
const PRIORITIES = [
  { value: "normal", label: "Normal" },
  { value: "high", label: "High" },
  { value: "low", label: "Low" },
]

export function EnquiryPopup({ company, onClose }: { company?: CompanyChoice; onClose: () => void }) {
  return (
    <Popup title="New enquiry" description={company ? company.name : "Who asked, and what do they need?"} onClose={onClose}>
      <Loaded load={enquiryDefaultsAction}>{(d) => <EnquiryForm defaults={d} company={company} />}</Loaded>
    </Popup>
  )
}

function EnquiryForm({ defaults, company }: { defaults: Defaults; company?: CompanyChoice }) {
  const create = useSubmissionKey(createEnquiryForCompanyAction)
  return (
    <ValidatedForm action={create} errorTitle="Enquiry not saved" className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
      <Fields defaults={defaults} company={company} />
    </ValidatedForm>
  )
}

function Fields({ defaults, company }: { defaults: Defaults; company?: CompanyChoice }) {
  const fill = useFormFill()
  const values = useFormValues()
  const [picked, setPicked] = useState<CompanyChoice | null>(company ?? null)
  const options = (list: { id: string; name: string }[]) => list.map((x) => ({ value: x.id, label: x.name }))

  /** Fills only what is still empty: nothing staff typed is replaced. */
  const fillEmpty = (found: FormValues) => {
    const blank = Object.fromEntries(Object.entries(found).filter(([k, v]) => v && !values[k]?.trim()))
    if (Object.keys(blank).length) fill(blank)
  }

  return (
    <>
      <div className="sm:col-span-2">
        <FormDropToFill
          compact
          section="enquiry"
          read={({ text }) => {
            const found = readEnquiry(text, defaults)
            // Opened from a company: whose enquiry it is, is known.
            return company ? { ...found, values: { ...found.values, company: undefined } } : found
          }}
          choices={{ serviceTypeId: options(defaults.services), leadSourceId: options(defaults.sources) }}
        />
      </div>
      <input type="hidden" name="companyId" value={picked?.id ?? ""} />
      {company ? (
        <input type="hidden" name="company" value={company.name} />
      ) : (
        <CompanyField
          label="Company"
          companies={defaults.companies}
          hint={(known, typed) => (known ? "Already in your companies" : typed.trim().length > 2 ? "New company: it is added for you" : undefined)}
          onPick={(c) => {
            setPicked(c)
            if (c) fillEmpty({ contact: c.contact ?? "", phone: c.phone ?? "", email: c.email ?? "" })
          }}
        />
      )}
      <TextField
        name="phone"
        label="Phone"
        type="tel"
        inputMode="tel"
        allow={BD_PHONE_TYPING}
        validate={bdPhoneProblem}
        maxLength={40}
        icon={PhoneIcon}
        defaultValue={company?.phone ?? ""}
      />
      <TextareaField
        name="description"
        label="What do they need?"
        required
        requiredMessage="Write what they need."
        maxLength={4000}
        rows={3}
        className="sm:col-span-2"
      />
      <DuplicateConfirmField className="sm:col-span-2">This is a different company — create it anyway</DuplicateConfirmField>
      <FormMore
        title="More details"
        description="Contact, source, service, who handles it"
        names={["contact", "email", "leadSourceId", "serviceTypeId", "assigneeId", "notes"]}
        className="sm:col-span-2"
      >
        <TextField name="contact" label="Contact person" maxLength={180} defaultValue={company?.contact ?? ""} />
        <TextField
          name="email"
          label="Email"
          type="email"
          inputMode="email"
          validate={validators.email}
          maxLength={180}
          icon={MailIcon}
          defaultValue={company?.email ?? ""}
        />
        <SelectField
          name="leadSourceId"
          label="How did they find us?"
          options={options(defaults.sources)}
          placeholder="Choose"
        />
        <SelectField
          name="serviceTypeId"
          label="Service"
          options={options(defaults.services)}
          placeholder="Choose"
        />
        <SelectField
          name="assigneeId"
          label="Who will handle it?"
          options={[{ value: "", label: "Nobody yet" }, ...defaults.employees.map((x) => ({ value: x.id, label: x.name }))]}
          placeholder="Nobody yet"
        />
        <SelectField name="priority" label="Priority" options={PRIORITIES} defaultValue="normal" />
        <DateField name="enquiryDate" label="Enquiry date" required defaultValue={defaults.today} max={defaults.today} />
        <TextareaField name="notes" label="Notes" maxLength={4000} rows={2} className="sm:col-span-2" />
      </FormMore>
      <SubmitButton className="sm:col-span-2">Save enquiry</SubmitButton>
    </>
  )
}
