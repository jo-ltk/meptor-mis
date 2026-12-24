"use client"

import { BriefcaseIcon, MailIcon, MapPinIcon, PhoneIcon, UserRoundCheckIcon } from "lucide-react"
import { DateField, SelectField, TextareaField, TextField, validators, type Option, type Validator } from "@/components/form/form-kit"
import { FormMore } from "@/components/records/form-more"
import { formatDate } from "@/lib/dates"
import { dateInputName, LEAD_DATE_FIELDS } from "@/lib/lead-milestones"
import { PHONE_TYPING, phoneProblem } from "@/lib/phone"

export type CandidateValues = {
  name: string
  phone: string | null
  email: string | null
  jobRole: string | null
  location: string | null
  assignedTo: string | null
  contactPerson: string | null
  nextFollowUp: string | null
  nonConversionReason: string | null
  notes: string | null
  enquiryDate: string
  sourceId: number | null
  stageId: number | null
  dates: Record<string, string | null>
}
export type CandidateSuggestions = { jobRoles: string[]; owners: string[] }

const MORE = ["email", "location", "followUpDate", "notes"]

/**
 * The fields of a candidate, the same when adding and when editing: what is needed to work with the person first, the rest
 * folded away. `values` = the record being edited; its unchanged values are never refused (older imports).
 */
export function CandidateFields({
  sources,
  stages,
  today,
  suggestions,
  values,
}: {
  sources: Option[]
  stages: Option[]
  today: string
  suggestions?: CandidateSuggestions
  values?: CandidateValues
}) {
  const unchanged =
    (stored: string | null | undefined, check: Validator): Validator =>
    (v, all) =>
      values && v.trim() === (stored ?? "").trim() ? null : check(v, all)
  const reached =
    (label: string): Validator =>
    (v, all) => {
      if (v > today) return `${label} date can't be in the future.`
      return all.enquiryDate && v < all.enquiryDate
        ? `${label} date can't be before the enquiry date (${formatDate(all.enquiryDate)}).`
        : null
    }
  const dateNames = LEAD_DATE_FIELDS.candidate.map((f) => dateInputName(f.key))

  return (
    <>
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
        <TextField
          name="name"
          label="Candidate name"
          required
          requiredMessage="Enter the candidate's name."
          maxLength={180}
          autoComplete="off"
          autoFocus
          placeholder="e.g. Priya Nair"
          defaultValue={values?.name}
          className="sm:col-span-2"
        />
        <TextField
          name="phone"
          label="Phone"
          type="tel"
          inputMode="tel"
          autoComplete="off"
          icon={PhoneIcon}
          maxLength={80}
          placeholder="+91 98470 12345"
          allow={PHONE_TYPING}
          allowMessage="Use digits, spaces, +, - and brackets only. Letters are not accepted."
          validate={unchanged(values?.phone, (v) => phoneProblem(v))}
          defaultValue={values?.phone ?? ""}
        />
        <TextField
          name="jobRole"
          label="Applied position"
          icon={BriefcaseIcon}
          maxLength={180}
          autoComplete="off"
          placeholder="e.g. Staff nurse"
          suggestions={suggestions?.jobRoles}
          defaultValue={values?.jobRole ?? ""}
        />
        <SelectField
          name="sourceId"
          label="Lead source"
          required
          options={sources}
          placeholder="How did they find you?"
          requiredMessage="Choose where this candidate came from."
          defaultValue={String(values?.sourceId ?? "")}
        />
        <SelectField
          name="stageId"
          label="Current stage"
          required
          options={stages}
          placeholder="Select a stage"
          requiredMessage="Choose the candidate's current stage."
          defaultValue={values ? String(values.stageId ?? "") : stages[0]?.value}
        />
        <TextField
          name="assignedTo"
          label="Assigned to"
          icon={UserRoundCheckIcon}
          maxLength={180}
          autoComplete="off"
          placeholder="Who looks after this candidate?"
          suggestions={suggestions?.owners}
          defaultValue={values?.assignedTo ?? ""}
          className="sm:col-span-2"
        />
      </div>

      <FormMore
        title="More details"
        description="Email, location, next follow-up and notes."
        names={values ? [...MORE, "contactPerson", "nonConversionReason"] : MORE}
        defaultOpen={!!values}
      >
        <TextField
          name="email"
          label="Email"
          type="email"
          inputMode="email"
          autoComplete="off"
          icon={MailIcon}
          maxLength={254}
          placeholder="name@example.com"
          validate={validators.email}
          defaultValue={values?.email ?? ""}
        />
        <TextField
          name="location"
          label="Location"
          icon={MapPinIcon}
          maxLength={180}
          placeholder="e.g. Kochi"
          defaultValue={values?.location ?? ""}
        />
        <DateField
          name="followUpDate"
          label="Next follow-up date"
          hint="Shown on the Follow-ups page until it is done."
          defaultValue={values?.nextFollowUp ?? ""}
        />
        <DateField
          name="enquiryDate"
          label="Enquiry date"
          required
          defaultValue={values?.enquiryDate ?? today}
          max={values && values.enquiryDate > today ? undefined : today}
          validate={unchanged(values?.enquiryDate, (v) => (v > today ? "Enquiry date can't be in the future." : null))}
        />
        {values && (
          <>
            <TextField name="contactPerson" label="Contact person" maxLength={180} defaultValue={values.contactPerson ?? ""} />
            <TextField
              name="nonConversionReason"
              label="Reason not selected"
              maxLength={500}
              placeholder="Only if the candidate is out"
              defaultValue={values.nonConversionReason ?? ""}
            />
          </>
        )}
        <TextareaField
          name="notes"
          label="Notes"
          maxLength={4000}
          rows={3}
          placeholder="Anything the team should know"
          defaultValue={values?.notes ?? ""}
          className="sm:col-span-2"
        />
      </FormMore>

      <FormMore
        title="Important dates"
        description="CV shared, interview, selection and joining. Only fill in what has already happened."
        names={dateNames}
      >
        {values && <DateField name="stageDate" label="Stage changed on" hint="Only if you changed the stage. Empty means today." />}
        {LEAD_DATE_FIELDS.candidate.map((f) => (
          <DateField
            key={f.key}
            name={dateInputName(f.key)}
            label={`${f.label} date`}
            defaultValue={values?.dates[f.key] ?? ""}
            max={values?.dates[f.key] && values.dates[f.key]! > today ? undefined : today}
            validate={unchanged(values?.dates[f.key], reached(f.label))}
          />
        ))}
      </FormMore>
    </>
  )
}
