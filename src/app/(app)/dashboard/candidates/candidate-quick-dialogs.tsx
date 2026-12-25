"use client"

import { useState } from "react"
import { toast } from "sonner"
import { DayInput } from "@/components/form/day-input"
import { RecordDialog } from "@/components/records/record-dialog"
import { StageBadge } from "@/components/sdk/stage-badge"
import { Button } from "@/components/ui/button"
import { controlClass } from "@/components/ui/control"
import { addDays, daysBetween, formatDate } from "@/lib/dates"
import type { CandidateRow, CandidateStage } from "@/lib/recruitment/candidate-view"
import { useAction } from "@/lib/use-action"
import { cn } from "@/lib/utils"
import { completeLeadFollowUpAction } from "../follow-ups/actions"
import { changeCandidateStage, setCandidateFollowUp } from "./actions"

const CHOICE =
  "flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-border px-3.5 py-2.5 transition-colors hover:bg-accent/60 has-checked:border-primary has-checked:bg-accent has-focus-visible:ring-2 has-focus-visible:ring-ring has-disabled:cursor-default has-disabled:opacity-60 has-disabled:hover:bg-transparent"
const RADIO = "size-4 shrink-0 accent-primary"

function Problem({ text }: { text: string | null }) {
  if (!text) return null
  return (
    <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2.5 text-destructive">
      {text}
    </p>
  )
}

function Buttons({ pending, disabled, children, onCancel }: { pending: boolean; disabled: boolean; children: string; onCancel: () => void }) {
  return (
    <div className="sticky -bottom-5 z-10 -mx-5 -mb-5 flex justify-end gap-2 rounded-b-2xl border-t border-border bg-card px-5 py-3 sm:-mx-6 sm:px-6">
      <Button type="button" size="lg" variant="outline" disabled={pending} onClick={onCancel}>
        Cancel
      </Button>
      <Button type="submit" size="lg" disabled={pending || disabled} aria-busy={pending}>
        {pending ? "Saving…" : children}
      </Button>
    </div>
  )
}

type Props = {
  candidate: CandidateRow
  today: string
  onClose: () => void
}

export function StageDialog({
  candidate,
  initialStageId = null,
  stages,
  today,
  onClose,
  onSaved,
}: Props & { initialStageId?: number | null; stages: CandidateStage[]; onSaved: (row: CandidateRow) => void }) {
  const [stageId, setStageId] = useState(initialStageId)
  const [date, setDate] = useState(today)
  const [reason, setReason] = useState("")
  const [problem, setProblem] = useState<string | null>(null)
  const [pending, run] = useAction()
  const chosen = stages.find((x) => x.id === stageId)
  const clearsFollowUp = !!candidate.nextFollowUp && (chosen?.category === "won" || chosen?.category === "lost")

  return (
    <RecordDialog open size="md" title="Change stage" description={candidate.name} onRequestClose={onClose}>
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          if (!stageId) return
          setProblem(null)
          void run(async () => {
            const r = await changeCandidateStage({ id: candidate.id, version: candidate.version, stageId, date, reason })
            if (!r.ok) return setProblem(r.error)
            onSaved({ ...candidate, ...r.data })
            toast.success(`${candidate.name} moved to ${r.data.stage}.`, { id: "candidate-saved" })
            onClose()
          })
        }}
      >
        <fieldset className="grid gap-2 sm:grid-cols-2">
          <legend className="mb-2 font-medium">Where is this candidate now?</legend>
          {stages
            .filter((x) => x.isActive || x.id === candidate.stageId)
            .map((x) => {
              const now = x.id === candidate.stageId
              return (
                <label key={x.id} className={CHOICE}>
                  <input
                    type="radio"
                    name="stage"
                    className={RADIO}
                    value={x.id}
                    checked={x.id === (stageId ?? candidate.stageId)}
                    disabled={now && !stageId}
                    onChange={() => setStageId(now ? null : x.id)}
                  />
                  <StageBadge label={x.label} category={x.category} />
                  {now && <span className="ms-auto text-caption text-muted-foreground">Now</span>}
                </label>
              )
            })}
        </fieldset>
        {chosen && (
          <>
            <label className="grid gap-1.5">
              <span className="font-medium">When did it change?</span>
              <DayInput
                aria-label="Date of the stage change"
                className={controlClass}
                value={date}
                onChange={setDate}
                min={candidate.enquiryDate}
                max={today}
                required
              />
            </label>
            {chosen.category === "lost" && (
              <label className="grid gap-1.5">
                <span className="font-medium">
                  Why? <span className="font-normal text-muted-foreground">(optional)</span>
                </span>
                <input
                  className={controlClass}
                  value={reason}
                  maxLength={500}
                  placeholder="e.g. Accepted another offer"
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
            )}
            {clearsFollowUp && (
              <p className="text-muted-foreground">
                The follow-up on {formatDate(candidate.nextFollowUp)} will be removed, because there is nothing left to follow up.
              </p>
            )}
          </>
        )}
        <Problem text={problem} />
        <Buttons pending={pending} disabled={!stageId || !date} onCancel={onClose}>
          Save stage
        </Buttons>
      </form>
    </RecordDialog>
  )
}

type What = "done" | "again" | "move"

export function FollowUpDialog({
  candidate,
  today,
  onClose,
  onSaved,
  onCompleted,
}: Props & {
  onSaved: (row: CandidateRow) => void
  /** Completed: the action does not say what the record looks like now, so it is read again. */
  onCompleted: (id: string) => void
}) {
  const current = candidate.nextFollowUp
  const [what, setWhat] = useState<What>(current ? "done" : "move")
  const [date, setDate] = useState("")
  const [problem, setProblem] = useState<string | null>(null)
  const [pending, run] = useAction()
  const late = current ? daysBetween(current, today) : 0
  const quick = [
    { label: "Today", date: today },
    { label: "Tomorrow", date: addDays(today, 1) },
    { label: "In 3 days", date: addDays(today, 3) },
    { label: "In a week", date: addDays(today, 7) },
  ]

  return (
    <RecordDialog
      open
      size="sm"
      title={current ? "Follow-up" : "Plan a follow-up"}
      description={
        current
          ? `${candidate.name} · ${formatDate(current)}${late > 0 ? ` (${late} ${late === 1 ? "day" : "days"} overdue)` : late === 0 ? " (today)" : ""}`
          : candidate.name
      }
      onRequestClose={onClose}
    >
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          setProblem(null)
          void run(async () => {
            if (what === "move") {
              const r = await setCandidateFollowUp({ id: candidate.id, version: candidate.version, date })
              if (!r.ok) return setProblem(r.error)
              onSaved({ ...candidate, ...r.data })
              toast.success(`Follow-up planned for ${formatDate(date)}.`, { id: "candidate-saved" })
            } else {
              const form = new FormData()
              form.set("id", candidate.id)
              form.set("date", current!)
              form.set("nextDate", what === "again" ? date : "")
              const r = await completeLeadFollowUpAction(form)
              if (r.error) return setProblem(r.error)
              onCompleted(candidate.id)
              toast.success(what === "again" ? `Done. Next follow-up on ${formatDate(date)}.` : "Follow-up done.", { id: "candidate-saved" })
            }
            onClose()
          })
        }}
      >
        {current && (
          <fieldset className="grid gap-2">
            <legend className="mb-2 font-medium">What happened?</legend>
            {(
              [
                ["done", "It is done"],
                ["again", "It is done, and I need to follow up again"],
                ["move", "Not yet, change the date"],
              ] as const
            ).map(([value, label]) => (
              <label key={value} className={CHOICE}>
                <input type="radio" name="what" className={RADIO} checked={what === value} onChange={() => setWhat(value)} />
                {label}
              </label>
            ))}
          </fieldset>
        )}
        {what !== "done" && (
          <div className="grid gap-2">
            <p className="font-medium">When do you want to follow up{current ? " next" : ""}?</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {quick.map((x) => (
                <button
                  key={x.label}
                  type="button"
                  aria-pressed={date === x.date}
                  onClick={() => setDate(x.date)}
                  className={cn(
                    "h-11 rounded-lg border px-2 text-sm font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-10",
                    date === x.date ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-accent",
                  )}
                >
                  {x.label}
                </button>
              ))}
            </div>
            <DayInput aria-label="Follow-up date" className={controlClass} value={date} onChange={setDate} min={today} />
          </div>
        )}
        <Problem text={problem} />
        <Buttons pending={pending} disabled={what !== "done" && !date} onCancel={onClose}>
          {what === "move" ? "Save follow-up" : "Mark as done"}
        </Buttons>
      </form>
    </RecordDialog>
  )
}
