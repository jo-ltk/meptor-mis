"use client"

import { BriefcaseIcon, Building2Icon, MailIcon, MapPinIcon, PhoneIcon, UserIcon, UserRoundCheckIcon } from "lucide-react"
import { DateField, SelectField, TextareaField, TextField, validators, type Option } from "@/components/form/form-kit"
import { FormMore } from "@/components/records/form-more"
import { HR_CONSULTATION_STATUSES, HR_CONVERSION_STATUSES, HR_FOLLOW_UP_STATUSES, HR_PROPOSAL_AGREEMENT_STATUSES } from "@/lib/domain"
import { PHONE_TYPING, phoneProblem } from "@/lib/phone"
import type { LeadDetail } from "../leads/lead-detail"
import { MilestoneDates, unchanged } from "../leads/lead-field-parts"

export type HrServiceSuggestions = { services: string[]; owners: string[] }

const STATUSES = [
  ["consultationStatus", "Consultation status", HR_CONSULTATION_STATUSES],
  ["proposalAgreementStatus", "Proposal / agreement status", HR_PROPOSAL_AGREEMENT_STATUSES],
  ["followUpStatus", "Follow-up status", HR_FOLLOW_UP_STATUSES],
  ["conversionStatus", "Conversion status", HR_CONVERSION_STATUSES],
] as const
const MORE = ["followUpDate", "commercialDetails", ...STATUSES.map(([name]) => name)]

/**
 * The fields of an HR service enquiry, the same when adding and when editing: who asked and what for first, the rest folded away.
 * `values` = the record being edited; its unchanged values are never refused (older imports).
 */
export function HrServiceFields({
  sources,
  stages,
  today,
  suggestions,
  values,
  defaultOwner = "",
  defaultSource = "",
  focus = "name",
}: {
  sources: Option[]
  stages: Option[]
  today: string
  suggestions?: HrServiceSuggestions
  values?: LeadDetail["lead"]
  /** New enquiries belong to the person adding them unless someone else is typed. */
  defaultOwner?: string
  defaultSource?: string
  focus?: string
}) {
  const hr = values?.hr
  return (
    <>
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
        <TextField
          name="name"
          label="Company name"
          required
          requiredMessage="Enter the company name."
          maxLength={180}
          autoComplete="off"
          autoFocus={focus === "name"}
          icon={Building2Icon}
          placeholder="e.g. Acme Foods Pvt Ltd"
          defaultValue={values?.name}
        />
        <TextField
          name="serviceType"
          label="What do they need?"
          icon={BriefcaseIcon}
          maxLength={180}
          autoComplete="off"
          placeholder="e.g. Payroll"
          suggestions={suggestions?.services}
          defaultValue={hr?.serviceType ?? ""}
        />
        <TextField
          name="contactPerson"
          label="Contact person"
          icon={UserIcon}
          maxLength={180}
          autoComplete="off"
          autoFocus={focus === "contactPerson"}
          placeholder="Who do you talk to there?"
          defaultValue={values?.contactPerson ?? ""}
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
        <TextField
          name="location"
          label="Location"
          icon={MapPinIcon}
          maxLength={180}
          placeholder="e.g. Kochi"
          defaultValue={values?.location ?? ""}
        />
        <SelectField
          name="sourceId"
          label="Lead source"
          required
          options={sources}
          placeholder="How did they find you?"
          requiredMessage="Choose where this enquiry came from."
          defaultValue={String(values?.sourceId ?? defaultSource)}
        />
        <TextField
          name="assignedTo"
          label="Assigned to"
          icon={UserRoundCheckIcon}
          maxLength={180}
          autoComplete="off"
          placeholder="Who looks after this enquiry?"
          suggestions={suggestions?.owners}
          defaultValue={values ? (values.assignedTo ?? "") : defaultOwner}
        />
        <TextareaField
          name="notes"
          label="Notes"
          maxLength={4000}
          rows={3}
          placeholder="What they asked for, in their words"
          defaultValue={values?.notes ?? ""}
          className="sm:col-span-2"
        />
      </div>

      <FormMore
        title="More details"
        description="Stage, next follow-up, fees and progress. The next step button fills most of this in for you."
        names={values ? [...MORE, "nonConversionReason"] : MORE}
        defaultOpen={!!values}
      >
        <SelectField
          name="stageId"
          label="Current stage"
          required
          options={stages}
          placeholder="Select a stage"
          requiredMessage="Choose the current stage."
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
        {values && (
          <TextField
            name="nonConversionReason"
            label="Reason not converted"
            maxLength={500}
            placeholder="Only if they said no"
            defaultValue={values.nonConversionReason ?? ""}
          />
        )}
        <TextareaField
          name="commercialDetails"
          label="Fees and terms"
          maxLength={2000}
          rows={2}
          placeholder="Fees, scope and terms discussed"
          defaultValue={hr?.commercialDetails ?? ""}
          className="sm:col-span-2"
        />
        {STATUSES.map(([name, label, options]) => {
          // An older import may hold a wording that is not in the list: keep it, or saving would wipe it.
          const stored = hr?.[name] ?? ""
          const all = stored && !(options as readonly string[]).includes(stored) ? [stored, ...options] : options
          return (
            <SelectField
              key={name}
              name={name}
              label={label}
              options={all.map((value) => ({ value, label: value }))}
              placeholder="Not recorded"
              defaultValue={stored}
            />
          )
        })}
      </FormMore>
      <MilestoneDates
        type="hr_service"
        values={values}
        today={today}
        description="Consultation, fees, proposal and agreement. Only fill in what has already happened."
      />
    </>
  )
}
