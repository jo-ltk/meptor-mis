"use client"

import { toast } from "sonner"
import { CancelButton, DuplicateConfirmField, SubmitButton, ValidatedForm, type Option } from "@/components/form/form-kit"
import { useSubmissionKey } from "@/components/form/submission-key"
import { FormDropToFill } from "@/components/drop-to-fill/form-drop-to-fill"
import { teamOptions } from "@/components/records/assignee-field"
import { takeOver } from "@/lib/drop-to-fill/handoff"
import { readCandidate } from "@/lib/drop-to-fill/readers"
import { candidateLink, showTip } from "@/lib/next-step-tip"
import { createCandidateAction } from "../../candidate-actions"
import { CandidateFields, type CandidateSuggestions } from "../candidate-fields"

export function CandidateForm({
  sources,
  stages,
  today,
  suggestions,
  defaultOwner,
  defaultSource,
}: {
  sources: Option[]
  stages: Option[]
  today: string
  suggestions: CandidateSuggestions
  defaultOwner?: string
  defaultSource?: string
}) {
  const save = useSubmissionKey(createCandidateAction)
  return (
    <ValidatedForm
      action={async (form) => {
        const result = await save(form)
        const id = result?.redirectTo && new URL(result.redirectTo, window.location.href).searchParams.get("lead")
        const tip =
          id &&
          !form.get("followUpDate") &&
          showTip({
            flow: "candidate",
            done: "Candidate added",
            next: "Don't forget to set a follow-up.",
            action: { label: "Set follow-up", href: candidateLink(id, "follow-up") },
            about: id,
          })
        if (id && !tip) toast.success("Candidate added.", { duration: 4000 })
        return result
      }}
      errorTitle="Candidate not saved"
      className="mx-auto grid w-full max-w-3xl! gap-4 rounded-2xl border border-border bg-card p-4 shadow-card sm:gap-5 sm:p-6"
    >
      <FormDropToFill
        section="candidate"
        read={({ text }) => readCandidate(text)}
        choices={{ sourceId: sources, assignedTo: teamOptions(suggestions.team) }}
        waiting={() => takeOver("candidate")}
      />
      <CandidateFields
        sources={sources}
        stages={stages}
        today={today}
        suggestions={suggestions}
        defaultOwner={defaultOwner}
        defaultSource={defaultSource}
      />
      <DuplicateConfirmField>This is a different candidate — save anyway</DuplicateConfirmField>
      <div className="flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:items-center">
        <p className="text-caption text-muted-foreground max-sm:text-center sm:me-auto">
          Only fields marked <span className="text-destructive">*</span> are needed. You can add the rest later.
        </p>
        <CancelButton href="/dashboard/candidates" />
        <SubmitButton>Save candidate</SubmitButton>
      </div>
    </ValidatedForm>
  )
}
