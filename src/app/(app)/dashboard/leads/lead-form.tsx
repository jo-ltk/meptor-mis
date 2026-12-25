"use client"

import { FormDropToFill } from "@/components/drop-to-fill/form-drop-to-fill"
import { CancelButton, DuplicateConfirmField, SubmitButton, ValidatedForm, type Option } from "@/components/form/form-kit"
import { useSubmissionKey } from "@/components/form/submission-key"
import { teamOptions } from "@/components/records/assignee-field"
import { readEmployer, readHrService } from "@/lib/drop-to-fill/readers"
import { LEAD_WORDS } from "@/lib/recruitment/lead-view"
import { createRecruitmentLeadAction } from "../candidate-actions"
import { EmployerFields, type EmployerSuggestions } from "../employers/employer-fields"
import { HrServiceFields, type HrServiceSuggestions } from "../hr-services/hr-service-fields"

type Shared = { sources: Option[]; stages: Option[]; today: string; defaultOwner?: string; defaultSource?: string }

/** Add an employer or an HR service enquiry. */
export function LeadForm(
  props: Shared &
    (
      | { type: "employer"; suggestions: EmployerSuggestions; withVacancies: boolean }
      | { type: "hr_service"; suggestions: HrServiceSuggestions }
    ),
) {
  const action = useSubmissionKey(createRecruitmentLeadAction)
  const { one, path } = LEAD_WORDS[props.type]
  return (
    <ValidatedForm
      action={action}
      errorTitle={`${one[0].toUpperCase()}${one.slice(1)} not saved`}
      className="mx-auto grid w-full max-w-3xl gap-6 rounded-2xl border border-border bg-card p-4 shadow-card sm:p-6"
    >
      <input type="hidden" name="leadType" value={props.type} />
      {props.type === "employer" ? (
        <>
          <FormDropToFill
            section="employer"
            read={({ text }) => readEmployer(text, props.suggestions.industries)}
            choices={{ sourceId: props.sources, industry: props.suggestions.industries.map((x) => ({ value: x, label: x })), assignedTo: teamOptions(props.suggestions.team) }}
          />
          <EmployerFields {...props} />
        </>
      ) : (
        <>
          <FormDropToFill
            section="hr_service"
            autoFocus
            read={({ text }) => readHrService(text, props.suggestions.services)}
            choices={{ sourceId: props.sources, serviceType: props.suggestions.services.map((x) => ({ value: x, label: x })), assignedTo: teamOptions(props.suggestions.team) }}
          />
          <HrServiceFields {...props} />
        </>
      )}
      <DuplicateConfirmField>This is a different {one} — save anyway</DuplicateConfirmField>
      <div className="flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:items-center">
        <p className="text-caption text-muted-foreground max-sm:text-center sm:me-auto">
          Only fields marked <span className="text-destructive">*</span> are needed. You can add the rest later.
        </p>
        <CancelButton href={path} />
        <SubmitButton>Save {one}</SubmitButton>
      </div>
    </ValidatedForm>
  )
}
