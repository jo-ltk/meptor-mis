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
import {
  HR_CONSULTATION_STATUSES,
  HR_CONVERSION_STATUSES,
  HR_FOLLOW_UP_STATUSES,
  HR_PROPOSAL_AGREEMENT_STATUSES,
  type LeadType,
} from "@/lib/domain"
import { PHONE_TYPING, phoneProblem } from "@/lib/phone"
import { useSubmissionKey } from "@/components/form/submission-key"
import { createRecruitmentLeadAction } from "../../candidate-actions"

const formatDate = (iso: string) => iso.split("-").reverse().join("/")

export function RecruitmentLeadForm({
  type,
  stages,
  sources,
  today,
}: {
  type: "employer" | "hr_service"
  stages: Option[]
  sources: Option[]
  today: string
}) {
  const action = useSubmissionKey(createRecruitmentLeadAction)
  const milestone =
    (label: string): Validator =>
    (v, values) => {
      if (v > today) return `${label} date can't be in the future.`
      const enquiry = values.enquiryDate
      if (enquiry && v < enquiry) return `${label} date can't be before the enquiry date (${formatDate(enquiry)}).`
      return null
    }
  const cancelHref = type === "employer" ? "/dashboard/employers" : "/dashboard/hr-services"
  return (
    <ValidatedForm
      action={action}
      errorTitle="Record not saved"
      fastSave
      className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] xl:grid-cols-[minmax(0,1fr)_24rem]"
    >
      <div className="grid min-w-0 gap-4">
        <input type="hidden" name="leadType" value={type} />
        <FormSection
          icon={UserIcon}
          title={type === "employer" ? "Employer" : "HR service enquiry"}
          description="Who enquired and how they reached you."
        >
          <TextField
            name="name"
            label={type === "employer" ? "Company name" : "Organisation / company name"}
            required
            requiredMessage={type === "employer" ? "Enter the company name." : "Enter the organisation name."}
            maxLength={180}
            autoFocus
            placeholder={type === "employer" ? "e.g. Acme Hospitals Pvt Ltd" : "e.g. Acme Pvt Ltd"}
            hint="The company, not the contact person — the person goes in Contact person below."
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
            label="Source"
            required
            options={sources}
            placeholder="Choose source"
            requiredMessage="Choose a source."
          />
          <SelectField
            name="stageId"
            label="Stage"
            required
            options={stages}
            placeholder="Choose stage"
            requiredMessage="Choose a stage."
            className="sm:col-span-2"
          />
        </FormSection>
        <FormSection icon={ContactIcon} title="Contact" description="Contact details for this organisation.">
          <TextField name="contactPerson" label="Contact person" maxLength={180} icon={UserRoundCheckIcon} />
          <TextField
            name="phone"
            label="Phone"
            type="tel"
            inputMode="tel"
            allow={PHONE_TYPING}
            validate={(v) => phoneProblem(v)}
            icon={PhoneIcon}
            maxLength={80}
          />
          <TextField
            name="email"
            label="Email"
            type="email"
            inputMode="email"
            validate={validators.email}
            icon={MailIcon}
            maxLength={254}
          />
          <TextField name="location" label="Location" maxLength={180} icon={MapPinIcon} />
        </FormSection>
        {type === "employer" ? (
          <FormSection icon={BriefcaseIcon} title="Hiring" description="Hiring needs and recruitment progress.">
            <TextField
              name="positionsRequired"
              label="Positions required"
              inputMode="numeric"
              maxLength={9}
              validate={(v) =>
                                !/^\d+$/.test(v.trim())
                                  ? "Enter a whole number, for example 5."
                                  : Number(v) > 10000
                                    ? "That is more than 10,000 positions. Check for an extra digit."
                                    : null
                              }
            />
            <TextField name="paymentModel" label="Payment model" maxLength={100} />
            <TextField name="feeDiscussion" label="Fee discussion" maxLength={1000} className="sm:col-span-2" />
            <TextField
              name="recruitmentStatus"
              label="Recruitment status"
              maxLength={200}
              placeholder="e.g. 3 of 5 positions in progress"
            />
            <TextField name="placementStatus" label="Placement status" maxLength={200} placeholder="e.g. 1 placed, 2 offered" />
            <TextField name="assignedTo" label="Assigned to" maxLength={180} icon={UserRoundCheckIcon} />
            <DateField name="followUpDate" label="Next follow-up date" hint="Shown on the Follow-ups page until it is completed." />
          </FormSection>
        ) : (
          <FormSection icon={BriefcaseIcon} title="Service" description="Service details and follow-up status.">
            <TextField name="serviceType" label="Service type" maxLength={180} />
            <SelectField
              name="conversionStatus"
              label="Conversion status"
              options={HR_CONVERSION_STATUSES.map((value) => ({ value, label: value }))}
              placeholder="Not recorded"
            />
            <DateField name="followUpDate" label="Follow-up date" />
            <SelectField
              name="consultationStatus"
              label="Consultation status"
              options={HR_CONSULTATION_STATUSES.map((value) => ({ value, label: value }))}
              placeholder="Not recorded"
            />
            <SelectField
              name="proposalAgreementStatus"
              label="Proposal / agreement status"
              options={HR_PROPOSAL_AGREEMENT_STATUSES.map((value) => ({ value, label: value }))}
              placeholder="Not recorded"
            />
            <SelectField
              name="followUpStatus"
              label="Follow-up status"
              options={HR_FOLLOW_UP_STATUSES.map((value) => ({ value, label: value }))}
              placeholder="Not recorded"
            />
            <TextareaField
              name="commercialDetails"
              label="Commercial details"
              maxLength={2000}
              rows={2}
              placeholder="Fees, scope and terms discussed"
              className="sm:col-span-2"
            />
            <TextField name="assignedTo" label="Assigned to" maxLength={180} icon={UserRoundCheckIcon} className="sm:col-span-2" />
          </FormSection>
        )}
        <FormSection icon={NotebookPenIcon} title="Notes">
          <TextareaField
            name="notes"
            label={type === "hr_service" ? "Remarks" : "Other / notes"}
            maxLength={4000}
            rows={4}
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
          {LEAD_DATE_FIELDS[type as LeadType].map((f) => (
            <DateField key={f.key} name={dateInputName(f.key)} label={`${f.label} date`} max={today} validate={milestone(f.label)} />
          ))}
        </FormSection>
        <div className="grid gap-3 rounded-2xl border border-border bg-card p-4 shadow-xs sm:p-5">
          <DuplicateConfirmField>
            {type === "employer" ? "This is a different employer — save anyway" : "This is a different HR service enquiry — save anyway"}
          </DuplicateConfirmField>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-1">
            <SubmitButton className="w-full">Save record</SubmitButton>
            <CancelButton href={cancelHref} className="w-full" />
          </div>
          <p className="text-caption text-muted-foreground">
            Fields marked <span className="text-destructive">*</span> are required.
          </p>
        </div>
      </aside>
    </ValidatedForm>
  )
}
