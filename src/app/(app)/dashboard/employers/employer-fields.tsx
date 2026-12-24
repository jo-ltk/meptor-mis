"use client"

import { BriefcaseIcon, Building2Icon, MailIcon, MapPinIcon, PhoneIcon, UserIcon, UserRoundCheckIcon } from "lucide-react"
import { DateField, SelectField, TextareaField, TextField, validators, type Option, type Validator } from "@/components/form/form-kit"
import { FormMore } from "@/components/records/form-more"
import { formatDate } from "@/lib/dates"
import { dateInputName, LEAD_DATE_FIELDS } from "@/lib/lead-milestones"
import { PHONE_TYPING, phoneProblem } from "@/lib/phone"
import { industryOf } from "@/lib/recruitment/employer-view"

export type EmployerValues = {
  name: string
  contactPerson: string | null
  phone: string | null
  email: string | null
  location: string | null
  assignedTo: string | null
  positionsRequired: number | null
  paymentModel: string | null
  feeDiscussion: string | null
  recruitmentStatus: string | null
  placementStatus: string | null
  nextFollowUp: string | null
  nonConversionReason: string | null
  notes: string | null
  enquiryDate: string
  sourceId: number | null
  stageId: number | null
  dates: Record<string, string | null>
  extra: Record<string, unknown>
}
export type EmployerSuggestions = { industries: string[]; owners: string[] }

const MORE = ["followUpDate", "paymentModel", "feeDiscussion", "recruitmentStatus", "placementStatus", "notes"]

const positionsProblem: Validator = (v) =>
  !/^\d+$/.test(v.trim())
    ? "Enter a whole number, for example 5."
    : Number(v) > 10000
      ? "That is more than 10,000 positions. Check for an extra digit."
      : null

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="grid min-w-0 gap-x-4 gap-y-3 sm:grid-cols-2">
      <legend className="mb-3 text-label font-semibold">{title}</legend>
      {children}
    </fieldset>
  )
}

/**
 * The fields of an employer, the same when adding and when editing: company, contact and need first, the rest folded away.
 * `values` = the record being edited; its unchanged values are never refused (older imports).
 */
export function EmployerFields({
  sources,
  stages,
  today,
  suggestions,
  values,
  defaultOwner = "",
  withVacancies = false,
  focus = "name",
}: {
  sources: Option[]
  stages: Option[]
  today: string
  suggestions?: EmployerSuggestions
  values?: EmployerValues
  /** New employers belong to the person adding them unless someone else is typed. */
  defaultOwner?: string
  /** Adding: the first role can be entered here and becomes a vacancy. */
  withVacancies?: boolean
  focus?: "name" | "contactPerson"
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
  const dateNames = LEAD_DATE_FIELDS.employer.map((f) => dateInputName(f.key))
  const askRole = !values && withVacancies

  return (
    <>
      <Group title="Company">
        <TextField
          name="name"
          label="Company name"
          required
          requiredMessage="Enter the company name."
          maxLength={180}
          autoComplete="off"
          autoFocus={focus === "name"}
          icon={Building2Icon}
          placeholder="e.g. Acme Hospitals Pvt Ltd"
          defaultValue={values?.name}
          className="sm:col-span-2"
        />
        <TextField
          name="industry"
          label="Industry"
          maxLength={120}
          autoComplete="off"
          placeholder="e.g. Healthcare"
          suggestions={suggestions?.industries}
          defaultValue={industryOf(values?.extra) ?? ""}
        />
        <TextField
          name="location"
          label="Location"
          icon={MapPinIcon}
          maxLength={180}
          placeholder="e.g. Kochi"
          defaultValue={values?.location ?? ""}
        />
      </Group>

      <Group title="Contact">
        <TextField
          name="contactPerson"
          label="Contact person"
          icon={UserIcon}
          maxLength={180}
          autoComplete="off"
          autoFocus={focus === "contactPerson"}
          placeholder="Who do you talk to there?"
          defaultValue={values?.contactPerson ?? ""}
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
          name="email"
          label="Email"
          type="email"
          inputMode="email"
          autoComplete="off"
          icon={MailIcon}
          maxLength={254}
          placeholder="name@company.com"
          validate={validators.email}
          defaultValue={values?.email ?? ""}
        />
      </Group>

      <Group title="Recruitment requirements">
        {askRole && (
          <TextField
            name="vacancyTitle"
            label="Role needed"
            icon={BriefcaseIcon}
            maxLength={180}
            autoComplete="off"
            placeholder="e.g. Staff nurse"
            hint="Saved as an open vacancy. You can add more roles later."
          />
        )}
        <TextField
          name="positionsRequired"
          label="Positions required"
          inputMode="numeric"
          maxLength={9}
          placeholder="e.g. 5"
          validate={positionsProblem}
          hint={values ? "In total. Each role is kept under Vacancies." : undefined}
          defaultValue={String(values?.positionsRequired ?? "")}
        />
        {askRole && (
          <TextareaField
            name="vacancyRequirements"
            label="What are they looking for?"
            maxLength={4000}
            rows={2}
            placeholder="Skills, experience, salary, shift…"
            className="sm:col-span-2"
          />
        )}
      </Group>

      <Group title="Ownership">
        <TextField
          name="assignedTo"
          label="Assigned to"
          icon={UserRoundCheckIcon}
          maxLength={180}
          autoComplete="off"
          placeholder="Who looks after this employer?"
          suggestions={suggestions?.owners}
          defaultValue={values ? (values.assignedTo ?? "") : defaultOwner}
        />
        <SelectField
          name="sourceId"
          label="Lead source"
          required
          options={sources}
          placeholder="How did they find you?"
          requiredMessage="Choose where this employer came from."
          defaultValue={String(values?.sourceId ?? "")}
        />
      </Group>

      <FormMore
        title="More details"
        description="Stage, next follow-up, fees, progress and notes."
        names={values ? [...MORE, "nonConversionReason"] : MORE}
        defaultOpen={!!values}
      >
        <SelectField
          name="stageId"
          label="Current stage"
          required
          options={stages}
          placeholder="Select a stage"
          requiredMessage="Choose the employer's current stage."
          defaultValue={values ? String(values.stageId ?? "") : stages[0]?.value}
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
        <TextField
          name="paymentModel"
          label="Payment model"
          maxLength={100}
          placeholder="e.g. One month's salary per hire"
          defaultValue={values?.paymentModel ?? ""}
        />
        <TextField
          name="feeDiscussion"
          label="Fee discussion"
          maxLength={1000}
          placeholder="What was said about fees"
          defaultValue={values?.feeDiscussion ?? ""}
          className="sm:col-span-2"
        />
        <TextField
          name="recruitmentStatus"
          label="Recruitment status"
          maxLength={200}
          placeholder="e.g. 3 of 5 positions in progress"
          defaultValue={values?.recruitmentStatus ?? ""}
        />
        <TextField
          name="placementStatus"
          label="Placement status"
          maxLength={200}
          placeholder="e.g. 1 placed, 2 offered"
          defaultValue={values?.placementStatus ?? ""}
        />
        {values && (
          <TextField
            name="nonConversionReason"
            label="Reason not converted"
            maxLength={500}
            placeholder="Only if the employer said no"
            defaultValue={values.nonConversionReason ?? ""}
            className="sm:col-span-2"
          />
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
        description="Proposal, agreement and joining. Only fill in what has already happened."
        names={dateNames}
      >
        {values && <DateField name="stageDate" label="Stage changed on" hint="Only if you changed the stage. Empty means today." />}
        {LEAD_DATE_FIELDS.employer.map((f) => (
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
