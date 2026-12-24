"use client"

import { CancelButton, DuplicateConfirmField, SubmitButton, ValidatedForm, type Option } from "@/components/form/form-kit"
import { useSubmissionKey } from "@/components/form/submission-key"
import { createRecruitmentLeadAction } from "../candidate-actions"
import { EmployerFields, type EmployerSuggestions } from "./employer-fields"

export function EmployerForm(props: {
  sources: Option[]
  stages: Option[]
  today: string
  suggestions: EmployerSuggestions
  defaultOwner: string
  withVacancies: boolean
}) {
  const action = useSubmissionKey(createRecruitmentLeadAction)
  return (
    <ValidatedForm
      action={action}
      errorTitle="Employer not saved"
      className="mx-auto grid w-full max-w-3xl gap-6 rounded-2xl border border-border bg-card p-4 shadow-card sm:p-6"
    >
      <input type="hidden" name="leadType" value="employer" />
      <EmployerFields {...props} />
      <DuplicateConfirmField>This is a different employer — save anyway</DuplicateConfirmField>
      <div className="flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:items-center">
        <p className="text-caption text-muted-foreground max-sm:text-center sm:me-auto">
          Only fields marked <span className="text-destructive">*</span> are needed. You can add the rest later.
        </p>
        <CancelButton href="/dashboard/employers" />
        <SubmitButton>Save employer</SubmitButton>
      </div>
    </ValidatedForm>
  )
}
