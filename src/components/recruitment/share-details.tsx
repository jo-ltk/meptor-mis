"use client"

import { useState } from "react"
import { Buttons, CHOICE, Optional, Problem, RADIO, useLeave } from "@/app/(app)/dashboard/leads/lead-dialogs"
import { DayInput } from "@/components/form/day-input"
import { RecordDialog } from "@/components/records/record-dialog"
import { controlClass, textareaClass } from "@/components/ui/control"
import { formatDate } from "@/lib/dates"
import { SUBMISSION_OUTCOME_LABEL, SUBMISSION_OUTCOMES, SUBMISSION_STAGE_LABEL, SUBMISSION_STAGES } from "@/lib/domain"
import type { VacancyCandidate } from "@/lib/recruitment/vacancy-view"
import { cn } from "@/lib/utils"
import type { Shares } from "./use-shares"

const STAGES: [string, string][] = SUBMISSION_STAGES.map((x) => [x, SUBMISSION_STAGE_LABEL[x]])
const OUTCOMES: [string, string][] = SUBMISSION_OUTCOMES.map((x) => [x, x === "pending" ? "No result yet" : SUBMISSION_OUTCOME_LABEL[x]])

/** Interview date, note, and every stage and result: what the one-press steps do not ask for. */
export function ShareDetails({
  share: latest,
  title,
  shares,
  onClose,
}: {
  share: VacancyCandidate
  title: string
  shares: Shares
  onClose: () => void
}) {
  // The copy the fields were filled from: a newer one read meanwhile must not pass for what is on screen (its version is sent).
  const [share] = useState(latest)
  const [stage, setStage] = useState(share.interviewStage)
  const [outcome, setOutcome] = useState(share.outcome)
  const [date, setDate] = useState(share.interviewDate ?? "")
  const [notes, setNotes] = useState(share.notes ?? "")
  const [problem, setProblem] = useState<string | null>(null)
  const { typed, leave } = useLeave(onClose)
  const changed =
    stage !== share.interviewStage ||
    outcome !== share.outcome ||
    date !== (share.interviewDate ?? "") ||
    notes.trim() !== (share.notes ?? "").trim()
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
      title={`Update ${share.candidateName}`}
      description={`${title} · CV shared ${formatDate(share.sharedDate)}`}
      onRequestClose={() => void leave()}
    >
      <form
        className="grid gap-5"
        onSubmit={async (e) => {
          e.preventDefault()
          setProblem(null)
          const refused = await shares.save(share, { interviewStage: stage, outcome, interviewDate: date, notes })
          if (refused === false) return
          if (refused) setProblem(refused)
          else onClose()
        }}
      >
        <label className="grid gap-1.5">
          <span className="font-medium">
            Interview date <Optional />
          </span>
          <DayInput
            aria-label="Interview date"
            className={controlClass}
            value={date}
            min={share.sharedDate}
            onChange={(v) => {
              typed()
              setDate(v)
              // A date for an interview means there is one.
              if (v && (stage === "cv_shared" || stage === "screening")) setStage("interview_scheduled")
            }}
          />
        </label>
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
        <fieldset>
          <legend className="mb-2 font-medium">How far are they?</legend>
          {choices("stage", STAGES, stage, setStage)}
        </fieldset>
        <fieldset>
          <legend className="mb-2 font-medium">What is the result?</legend>
          {choices("outcome", OUTCOMES, outcome, setOutcome)}
        </fieldset>
        <Problem text={problem} />
        <Buttons pending={shares.busy.has(share.id)} disabled={!changed} onCancel={() => void leave()}>
          Save update
        </Buttons>
      </form>
    </RecordDialog>
  )
}
