"use client"

import {
  BriefcaseIcon,
  CalendarCheckIcon,
  ContactIcon,
  MailIcon,
  MapPinIcon,
  NotebookPenIcon,
  PhoneIcon,
  UserIcon,
  UserRoundCheckIcon,
} from "lucide-react"
import {
  DuplicateConfirmField,
  DateField,
  FormSection,
  SelectField,
  CancelButton,
  SubmitButton,
  TextareaField,
  TextField,
  ValidatedForm,
  validators,
  type Option,
  type Validator,
} from "@/components/form/form-kit"
import { dateInputName, LEAD_DATE_FIELDS } from "@/lib/lead-milestones"
import { PHONE_TYPING, phoneProblem } from "@/lib/phone"
import { CvAutofill, type CvAutofillAvailability } from "@/components/candidates/cv-autofill"
import { useSubmissionKey } from "@/components/form/submission-key"
import { createCandidateAction } from "../../candidate-actions"

const formatDate = (iso: string) => iso.split("-").reverse().join("/")

export function CandidateForm({
  sources,
  stages,
  today,
  cvAutofill,
}: {
  sources: Option[]
  stages: Option[]
  today: string
  cvAutofill: CvAutofillAvailability
}) {
  const action = useSubmissionKey(createCandidateAction)
  const milestone =
    (label: string): Validator =>
    (v, values) => {
      if (v > today) return `${label} date can't be in the future.`
      const enquiry = values.enquiryDate
      if (enquiry && v < enquiry) return `${label} date can't be before the enquiry date (${formatDate(enquiry)}).`
      return null
    }

  return (
    <ValidatedForm
      action={action}
      errorTitle="Candidate not saved"
      fastSave
      className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] xl:grid-cols-[minmax(0,1fr)_24rem]"
    >
      <div className="grid min-w-0 gap-4">
        <CvAutofill availability={cvAutofill} />
        <FormSection icon={UserIcon} title="Candidate" description="Who they are and how they reached you.">
          <TextField
            name="name"
            label="Candidate name"
            required
            requiredMessage="Enter the candidate's name."
            maxLength={180}
            autoComplete="off"
            autoFocus
            placeholder="e.g. Priya Nair"
            className="sm:col-span-2"
          />
          <DateField
            name="enquiryDate"
            label="Enquiry date"
            required
            defaultValue={today}
            max={today}
            validate={(v) => (v > today ? "Enquiry date can't be in the future." : null)}
          />
          <SelectField
            name="sourceId"
            label="Lead source"
            required
            options={sources}
            placeholder="Select a source"
            requiredMessage="Choose where this candidate came from."
          />
          <SelectField
            name="stageId"
            label="Current stage"
            required
            options={stages}
            placeholder="Select a stage"
            requiredMessage="Choose the candidate's current stage."
            className="sm:col-span-2"
          />
        </FormSection>

        <FormSection
          icon={ContactIcon}
          title="Contact and role"
          description="Used to spot duplicates. Add at least a phone or email if you have one."
        >
          <TextField
            name="phone"
            label="Phone"
            type="tel"
            inputMode="tel"
            autoComplete="off"
            icon={PhoneIcon}
            maxLength={80}
            placeholder="+91 98765 43210"
            allow={PHONE_TYPING}
            allowMessage="Use digits, spaces, +, - and brackets only. Letters are not accepted."
            validate={(v) => phoneProblem(v)}
            hint="10-digit mobile, or + and the country code."
          />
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
          />
          <TextField name="jobRole" label="Job role" icon={BriefcaseIcon} maxLength={180} placeholder="e.g. Staff nurse" />
          <TextField name="location" label="Location" icon={MapPinIcon} maxLength={180} placeholder="e.g. Kochi" />
          <TextField
            name="assignedTo"
            label="Assigned to"
            icon={UserRoundCheckIcon}
            maxLength={180}
            placeholder="Team member"
          />
          <DateField name="followUpDate" label="Next follow-up date" hint="Shown on the Follow-ups page until it is completed." />
        </FormSection>

        <FormSection icon={NotebookPenIcon} title="Notes">
          <TextareaField
            name="notes"
            label="Other / notes"
            maxLength={4000}
            rows={4}
            placeholder="Anything the team should know"
            className="sm:col-span-2"
          />
        </FormSection>
      </div>

      <aside className="grid min-w-0 gap-4 lg:sticky lg:top-4">
        <FormSection
          icon={CalendarCheckIcon}
          title="Milestone dates"
          description="Fill in only the steps already reached. Nothing is guessed."
          className="[&>div]:lg:grid-cols-1"
        >
          {LEAD_DATE_FIELDS.candidate.map((f) => (
            <DateField key={f.key} name={dateInputName(f.key)} label={`${f.label} date`} max={today} validate={milestone(f.label)} />
          ))}
        </FormSection>

        <div className="grid gap-3 rounded-2xl border border-border bg-card p-4 shadow-xs sm:p-5">
          <DuplicateConfirmField>This is a different candidate — save anyway</DuplicateConfirmField>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-1">
            <SubmitButton className="w-full">Save candidate</SubmitButton>
            <CancelButton href="/dashboard/candidates" className="w-full" />
          </div>
          <p className="text-caption text-muted-foreground">
            Fields marked <span className="text-destructive">*</span> are required.
          </p>
        </div>
      </aside>
    </ValidatedForm>
  )
}
