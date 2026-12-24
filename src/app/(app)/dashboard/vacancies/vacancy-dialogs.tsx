"use client"

import { useState } from "react"
import Link from "next/link"
import { toast } from "sonner"
import { DayInput } from "@/components/form/day-input"
import { RecordDialog } from "@/components/records/record-dialog"
import { buttonVariants } from "@/components/ui/button"
import { controlClass, textareaClass } from "@/components/ui/control"
import { SUBMISSION_OUTCOME_LABEL, SUBMISSION_OUTCOMES, SUBMISSION_STAGE_LABEL, SUBMISSION_STAGES } from "@/lib/domain"
import type { VacancyCandidate } from "@/lib/recruitment/vacancy-view"
import { useAction } from "@/lib/use-action"
import { cn } from "@/lib/utils"
import { Buttons, CHOICE, Optional, Problem, RADIO, useLeave, type SharedCv } from "../employers/employer-quick-dialogs"
import { updateSubmissionAction } from "../recruitment-actions"
import type { VacancyFormValues } from "./vacancy-form-values"
import { VacancyForm } from "./vacancy-forms"
import type { VacancySummary } from "./vacancy-live-state"

export type EmployerChoice = { id: string; name: string; contactPerson?: string | null; location?: string | null }

/** Add a vacancy, or change one (`initial.id`). */
export function VacancyEditor({
  employers,
  initial,
  employerName,
  noEmployer,
  onClose,
  onSaved,
}: {
  employers: EmployerChoice[]
  initial: VacancyFormValues
  /** Editing: the vacancy's own employer, also when it is archived. */
  employerName?: string
  /** Why nothing can be added, when there is no employer to choose. */
  noEmployer: string
  onClose: () => void
  onSaved: (vacancy: VacancySummary) => void
}) {
  const { typed, leave } = useLeave(onClose)
  const editing = !!initial.id
  return (
    <RecordDialog
      open
      size="md"
      title={editing ? "Edit vacancy" : "Add a vacancy"}
      description={editing ? `${initial.title} at ${employerName}` : "A vacancy is one job an employer wants to fill."}
      onRequestClose={() => void leave()}
    >
      {editing || employers.length ? (
        <div onInput={typed}>
          <VacancyForm
            employers={employers}
            currentEmployerName={employerName}
            initial={initial}
            submitLabel={editing ? "Save changes" : "Add vacancy"}
            onCancel={() => void leave()}
            onSaved={onSaved}
          />
        </div>
      ) : (
        <div className="grid justify-items-start gap-4">
          <p className="text-muted-foreground">{noEmployer}</p>
          <Link href="/dashboard/leads/new?type=employer" className={buttonVariants()}>
            Add employer
          </Link>
        </div>
      )}
    </RecordDialog>
  )
}

/** What happened with one candidate: how far the interviews are and the result, in one save. */
export function CandidateUpdateDialog({
  candidate,
  vacancyTitle,
  onClose,
  onSaved,
}: {
  candidate: VacancyCandidate
  vacancyTitle: string
  onClose: () => void
  onSaved: (shared: SharedCv) => void
}) {
  const [stage, setStage] = useState(candidate.interviewStage)
  const [outcome, setOutcome] = useState(candidate.outcome)
  const [date, setDate] = useState(candidate.interviewDate ?? "")
  const [notes, setNotes] = useState(candidate.notes ?? "")
  const [problem, setProblem] = useState<string | null>(null)
  const [pending, run] = useAction()
  const { typed, leave } = useLeave(onClose)
  const askDate = !!date || (stage !== "cv_shared" && stage !== "screening")
  const changed =
    stage !== candidate.interviewStage ||
    outcome !== candidate.outcome ||
    date !== (candidate.interviewDate ?? "") ||
    notes.trim() !== (candidate.notes ?? "").trim()
  const choices = (name: string, labels: [string, string][], value: string, pick: (v: string) => void) => (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {labels.map(([key, label]) => (
        <label key={key} className={cn(CHOICE, "gap-2 px-3 max-sm:last:odd:col-span-2")}>
          <input
            type="radio"
            name={name}
            className={RADIO}
            checked={value === key}
            onChange={() => {
              typed()
              pick(key)
            }}
          />
          {label}
        </label>
      ))}
    </div>
  )

  return (
    <RecordDialog
      open
      size="md"
      title={`Update ${candidate.candidateName}`}
      description={vacancyTitle}
      onRequestClose={() => void leave()}
    >
      <form
        className="grid gap-5"
        onSubmit={(e) => {
          e.preventDefault()
          setProblem(null)
          void run(async () => {
            const r = await updateSubmissionAction({ id: candidate.id, interviewStage: stage, outcome, interviewDate: date, notes })
            if (!r.ok) return setProblem(r.error)
            toast.success(`${candidate.candidateName} updated.`, { id: "vacancy-candidate" })
            onSaved({ id: candidate.id, candidateName: candidate.candidateName, panel: r.data.panel })
          })
        }}
      >
        <fieldset>
          <legend className="mb-2 font-medium">How far are they?</legend>
          {choices(
            "stage",
            SUBMISSION_STAGES.map((x) => [x, SUBMISSION_STAGE_LABEL[x]]),
            stage,
            setStage,
          )}
        </fieldset>
        {askDate && (
          <label className="grid gap-1.5">
            <span className="font-medium">
              Interview date <Optional />
            </span>
            <DayInput
              aria-label="Interview date"
              className={controlClass}
              value={date}
              min={candidate.sharedDate}
              onChange={(v) => {
                typed()
                setDate(v)
              }}
            />
          </label>
        )}
        <fieldset>
          <legend className="mb-2 font-medium">What is the result?</legend>
          {choices(
            "outcome",
            SUBMISSION_OUTCOMES.map((x) => [x, x === "pending" ? "No result yet" : SUBMISSION_OUTCOME_LABEL[x]]),
            outcome,
            setOutcome,
          )}
        </fieldset>
        <label className="grid gap-1.5">
          <span className="font-medium">
            Note <Optional />
          </span>
          <textarea
            className={textareaClass}
            rows={2}
            maxLength={2000}
            value={notes}
            placeholder="e.g. Good interview, can join in two weeks"
            onChange={(e) => {
              typed()
              setNotes(e.target.value)
            }}
          />
        </label>
        <Problem text={problem} />
        <Buttons pending={pending} disabled={!changed} onCancel={() => void leave()}>
          Save update
        </Buttons>
      </form>
    </RecordDialog>
  )
}
