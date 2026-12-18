/** Shared form fields of the lead forms (create and edit). Plain inputs: usable from server and client components. */
import { controlClass, textareaClass } from "@/components/ui/control"
import {
  HR_CONSULTATION_STATUSES,
  HR_CONVERSION_STATUSES,
  HR_FOLLOW_UP_STATUSES,
  HR_PROPOSAL_AGREEMENT_STATUSES,
  type LeadType,
} from "@/lib/domain"
import { dateInputName, LEAD_DATE_FIELDS } from "@/lib/lead-milestones"

const CONTROL = controlClass

function StatusSelect({ name, label, options, value }: { name: string; label: string; options: readonly string[]; value?: string | null }) {
  // A legacy value that is not in the list stays selectable so editing the record never silently drops it.
  const list = value && !options.includes(value) ? [value, ...options] : options
  return (
    <label className="grid gap-1">
      {label}
      <select name={name} defaultValue={value ?? ""} className={CONTROL}>
        <option value="">Not recorded</option>
        {list.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    </label>
  )
}

/** One date input per milestone of the lead type; blank = nothing recorded (an existing date is never cleared). */
export function LeadDateInputs({
  type,
  values,
  max,
}: {
  type: LeadType
  values?: Record<string, string | null | undefined>
  max?: string
}) {
  return (
    <fieldset className="grid gap-3 rounded-md border p-3 sm:col-span-2 sm:grid-cols-2">
      <legend className="px-1 text-sm font-medium">Milestone dates</legend>
      <p className="text-xs text-muted-foreground sm:col-span-2">
        Enter the date each step was reached. Leave a field empty if it has not happened or the date is unknown; nothing is guessed.
      </p>
      {LEAD_DATE_FIELDS[type].map((f) => (
        <label key={f.key} className="grid gap-1 text-sm">
          {f.label} date
          <input
            type="date"
            name={dateInputName(f.key)}
            defaultValue={values?.[f.key] ?? ""}
            max={max}
            data-not-before="enquiryDate"
            className={CONTROL}
          />
        </label>
      ))}
    </fieldset>
  )
}

export function EmployerStatusInputs({
  recruitmentStatus,
  placementStatus,
}: {
  recruitmentStatus?: string | null
  placementStatus?: string | null
}) {
  return (
    <>
      <label className="grid gap-1">
        Recruitment status
        <input
          name="recruitmentStatus"
          defaultValue={recruitmentStatus ?? ""}
          maxLength={200}
          placeholder="e.g. 3 of 5 positions in progress"
          className={CONTROL}
        />
      </label>
      <label className="grid gap-1">
        Placement status
        <input
          name="placementStatus"
          defaultValue={placementStatus ?? ""}
          maxLength={200}
          placeholder="e.g. 1 placed, 2 offered"
          className={CONTROL}
        />
      </label>
    </>
  )
}

export function HrStatusInputs({
  values,
}: {
  values?: {
    consultationStatus?: string | null
    commercialDetails?: string | null
    proposalAgreementStatus?: string | null
    followUpStatus?: string | null
    conversionStatus?: string | null
  }
}) {
  return (
    <>
      <StatusSelect
        name="consultationStatus"
        label="Consultation status"
        options={HR_CONSULTATION_STATUSES}
        value={values?.consultationStatus}
      />
      <StatusSelect
        name="proposalAgreementStatus"
        label="Proposal / agreement status"
        options={HR_PROPOSAL_AGREEMENT_STATUSES}
        value={values?.proposalAgreementStatus}
      />
      <StatusSelect name="followUpStatus" label="Follow-up status" options={HR_FOLLOW_UP_STATUSES} value={values?.followUpStatus} />
      <StatusSelect name="conversionStatus" label="Conversion status" options={HR_CONVERSION_STATUSES} value={values?.conversionStatus} />
      <label className="grid gap-1 sm:col-span-2">
        Commercial details
        <textarea
          name="commercialDetails"
          defaultValue={values?.commercialDetails ?? ""}
          maxLength={2000}
          rows={2}
          placeholder="Fees, scope and terms discussed"
          className={textareaClass}
        />
      </label>
    </>
  )
}
