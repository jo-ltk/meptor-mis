"use client"

import { useEffect, useRef, useState } from "react"
import { Button } from "@ui-sdk/react/button"
import { Input } from "@ui-sdk/react/input"
import { Textarea } from "@ui-sdk/react/textarea"
import { ArrowRightIcon } from "lucide-react"
import { toast } from "sonner"
import { confirmDialog } from "@/components/confirm-dialog"
import { DropToFill } from "@/components/drop-to-fill/drop-to-fill"
import { DayInput } from "@/components/form/day-input"
import { FillTag, markOf, type FillMarks } from "@/components/form/fill-mark"
import { confirmDiscard } from "@/components/form/form-kit"
import { RecordDialog } from "@/components/records/record-dialog"
import { PHASE, StageBadge, stagePhase } from "@/components/sdk/stage-badge"
import { BusyLabel } from "@/components/ui/busy-label"
import { buttonVariants } from "@/components/ui/button"
import { controlClass, textareaClass } from "@/components/ui/control"
import { addDays, daysBetween, formatDate } from "@/lib/dates"
import { followableCategories, type LeadType } from "@/lib/domain"
import { readFollowUp } from "@/lib/drop-to-fill/readers"
import { isFinished, LEAD_WORDS, stageQuestion, type LeadRow, type LeadStage } from "@/lib/recruitment/lead-view"
import { answerOf, useAction } from "@/lib/use-action"
import { cn } from "@/lib/utils"
import { followUpSaving, dueChange } from "@/lib/follow-up-pending"
import { changeLeadFollowUp, changeLeadStage } from "./lead-changes-actions"
import { cheer } from "@/components/fun/cheer"

export const CHOICE =
  "flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-border px-3.5 py-2.5 transition-colors hover:bg-accent/60 has-checked:border-primary has-checked:bg-accent has-focus-visible:ring-3 has-focus-visible:ring-ring/45 has-disabled:cursor-default has-disabled:opacity-60 has-disabled:hover:bg-transparent"
export const RADIO = "size-4 shrink-0 accent-primary"
/** A choice in the colour of its stage. */
const STAGE_CHOICE = "border-transparent has-checked:border-(color:--phase)/40 has-checked:bg-(--phase-soft)"
export const Optional = () => <span className="font-normal text-muted-foreground">(optional)</span>
const TEXT_BUTTON =
  "cursor-pointer rounded-sm font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/45"

export function Problem({ text }: { text: string | null }) {
  if (!text) return null
  return (
    <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2.5 text-destructive">
      {text}
    </p>
  )
}

export function Buttons({
  pending,
  disabled,
  children,
  onCancel,
}: {
  pending: boolean
  disabled: boolean
  children: string
  onCancel: () => void
}) {
  return (
    <div className="sticky -bottom-5 z-10 -mx-5 -mb-5 flex justify-end gap-2 rounded-b-2xl border-t border-border bg-card px-5 py-3 sm:-mx-6 sm:px-6">
      <Button className={buttonVariants({ size: "lg", variant: "outline" })} disabled={pending} onClick={onCancel}>
        Cancel
      </Button>
      <Button type="submit" className={buttonVariants({ size: "lg" })} disabled={pending || disabled} aria-busy={pending}>
        <BusyLabel busy={pending ? "Saving…" : undefined}>{children}</BusyLabel>
      </Button>
    </div>
  )
}

/** Closing a dialog with something typed in it asks first. */
export function useLeave(onClose: () => void) {
  const typed = useRef(false)
  const asking = useRef(false)
  return {
    typed: () => {
      typed.current = true
    },
    leave: async () => {
      if (asking.current) return
      asking.current = true
      const ok = !typed.current || (await confirmDiscard().finally(() => (asking.current = false)))
      asking.current = false
      if (ok) onClose()
    },
  }
}

/** One press for the usual days, or any other date. */
function FollowUpDays({
  today,
  date,
  onDate,
  planned,
  canSkip,
}: {
  today: string
  date: string
  onDate: (date: string) => void
  planned?: string | null
  canSkip?: boolean
}) {
  const days = [
    ...(planned && planned > today ? [{ label: `Keep ${formatDate(planned)}`, date: planned }] : [{ label: "Today", date: today }]),
    { label: "Tomorrow", date: addDays(today, 1) },
    { label: "In 3 days", date: addDays(today, 3) },
    { label: "In a week", date: addDays(today, 7) },
  ]
  return (
    <>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {days.map((x) => (
          <Button
            key={x.label}
            aria-pressed={date === x.date}
            onClick={() => onDate(x.date)}
            className={cn(
              "h-11 cursor-pointer rounded-full border px-2 text-sm font-medium transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/45 sm:h-10",
              date === x.date ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-accent",
            )}
          >
            {x.label}
          </Button>
        ))}
      </div>
      <div className="flex items-center gap-3">
        <DayInput aria-label="Follow-up date" className={controlClass} value={date} onChange={onDate} min={today} />
        {canSkip && date && (
          <Button className={cn(TEXT_BUTTON, "shrink-0")} onClick={() => onDate("")}>
            No follow-up
          </Button>
        )}
      </div>
    </>
  )
}

const NOTE_LENGTH = 1000

function Note({ label, one, value, onChange }: { label: React.ReactNode; one: string; value: string; onChange: (text: string) => void }) {
  return (
    <label className="grid gap-1.5">
      <span className="font-medium">{label}</span>
      <Textarea
        className={textareaClass}
        rows={2}
        maxLength={NOTE_LENGTH}
        value={value}
        placeholder="e.g. Called Anita, she wants to decide by Friday"
        onChange={(e) => onChange(e.target.value)}
      />
      <span className="text-caption text-muted-foreground">Kept in the {one}&apos;s history with today&apos;s date and your name.</span>
    </label>
  )
}

type Props<R> = { type: LeadType; row: R; today: string; onClose: () => void; onSaved: (row: R) => void }

/**
 * Move a record to another stage. `step` = opened from "next step": the stage is already chosen and shown on its own, and the
 * note and the next follow-up are asked in the same save.
 */
export function StageDialog<R extends LeadRow>({
  type,
  row,
  stages,
  initialStageId = null,
  step,
  today,
  endNote,
  onClose,
  onSaved,
}: Props<R> & {
  stages: LeadStage[]
  initialStageId?: number | null
  step?: string
  /** Shown when the chosen stage ends the record's journey. */
  endNote?: React.ReactNode
}) {
  const { one } = LEAD_WORDS[type]
  const guided = type === "hr_service"
  const [stageId, setStageId] = useState(initialStageId)
  const [choosing, setChoosing] = useState(!guided || !initialStageId)
  const [date, setDate] = useState(today)
  const [otherDay, setOtherDay] = useState(!guided)
  const [reason, setReason] = useState("")
  const [note, setNote] = useState("")
  const planned = row.nextFollowUp
  const [nextDate, setNextDate] = useState(planned && planned > today ? planned : addDays(today, 3))
  const [problem, setProblem] = useState<string | null>(null)
  const [pending, run] = useAction()
  const { typed, leave } = useLeave(onClose)
  const chosen = stages.find((x) => x.id === stageId)
  const ends = isFinished(chosen?.category)

  return (
    <RecordDialog
      open
      size={choosing ? "md" : "sm"}
      title={step && !choosing ? step : "Change stage"}
      description={row.name}
      onRequestClose={() => void leave()}
    >
      <form
        className="grid gap-4"
        onSubmit={async (e) => {
          e.preventDefault()
          if (!stageId) return
          setProblem(null)
          const now = stages.find((x) => x.id === row.stageId)
          const question = now && chosen ? stageQuestion(type, row.name, now, chosen) : null
          if (question && !(await confirmDialog(question))) return
          void run(async () => {
            const r = await changeLeadStage({
              type,
              id: row.id,
              version: row.version,
              stageId,
              date,
              reason,
              confirmed: !!question,
              ...(guided ? { note, nextDate: ends ? "" : nextDate } : {}),
            })
            if (!r.ok) return setProblem(r.error)
            onSaved({ ...row, ...r.data })
            if (type === "candidate" && chosen?.category === "won" && now?.category !== "won") cheer("balloons")
            toast.success(`${row.name} moved to ${r.data.stage}.`, {
              id: "lead-saved",
              description: guided && r.data.nextFollowUp ? `Next follow-up on ${formatDate(r.data.nextFollowUp)}.` : undefined,
            })
            onClose()
          })
        }}
      >
        {choosing ? (
          <fieldset className="grid gap-1 sm:grid-cols-2">
            <legend className="mb-2 font-medium">Where is this {one} now?</legend>
            {stages
              .filter((x) => x.isActive || x.id === row.stageId)
              .map((x) => {
                const now = x.id === row.stageId
                return (
                  <label key={x.id} className={cn(CHOICE, PHASE[stagePhase(x.label, x.category)], STAGE_CHOICE)}>
                    <input
                      type="radio"
                      name="stage"
                      className={cn(RADIO, "accent-(--phase)")}
                      value={x.id}
                      checked={x.id === (stageId ?? row.stageId)}
                      disabled={now && !stageId}
                      onChange={() => setStageId(now ? null : x.id)}
                    />
                    <StageBadge label={x.label} category={x.category} />
                    {now && <span className="ms-auto text-caption text-muted-foreground">Now</span>}
                  </label>
                )
              })}
          </fieldset>
        ) : (
          chosen && (
            <div className="grid gap-2.5 rounded-xl bg-muted/50 p-4">
              <p className="flex flex-wrap items-center gap-2">
                <StageBadge label={row.stage} category={row.stageCategory} />
                <ArrowRightIcon aria-label="becomes" className="size-4 text-muted-foreground" />
                <StageBadge label={chosen.label} category={chosen.category} />
              </p>
              <p className="flex flex-wrap gap-x-4 gap-y-1">
                <Button className={TEXT_BUTTON} onClick={() => setChoosing(true)}>
                  Choose another stage
                </Button>
                {!otherDay && (
                  <Button className={TEXT_BUTTON} onClick={() => setOtherDay(true)}>
                    It was not today
                  </Button>
                )}
              </p>
            </div>
          )
        )}
        {chosen && (
          <>
            {(otherDay || (guided && choosing)) && (
              <label className="grid gap-1.5">
                <span className="font-medium">When did it change?</span>
                <DayInput
                  aria-label="Date of the stage change"
                  className={controlClass}
                  value={date}
                  onChange={setDate}
                  min={row.enquiryDate}
                  max={today}
                  required
                />
              </label>
            )}
            {chosen.category === "lost" && (
              <label className="grid gap-1.5">
                <span className="font-medium">
                  Why? <Optional />
                </span>
                <Input
                  className={controlClass}
                  value={reason}
                  maxLength={500}
                  placeholder={type === "candidate" ? "e.g. Accepted another offer" : "e.g. Chose another company"}
                  onChange={(e) => {
                    typed()
                    setReason(e.target.value)
                  }}
                />
              </label>
            )}
            {guided && !ends && (
              <div className="grid gap-2">
                <p className="font-medium">When will you follow up?</p>
                <FollowUpDays today={today} date={nextDate} onDate={setNextDate} planned={planned} canSkip />
              </div>
            )}
            {guided && (
              <Note
                label={
                  <>
                    What was said? <Optional />
                  </>
                }
                one={one}
                value={note}
                onChange={(v) => {
                  typed()
                  setNote(v)
                }}
              />
            )}
            {ends && planned && (
              <p className="text-muted-foreground">
                The follow-up on {formatDate(planned)} will be removed, because there is nothing left to follow up.
              </p>
            )}
            {ends && endNote}
          </>
        )}
        <Problem text={problem} />
        <Buttons pending={pending} disabled={!stageId || !date} onCancel={() => void leave()}>
          {chosen && !choosing ? `Done, move to ${chosen.label}` : "Save stage"}
        </Buttons>
      </form>
    </RecordDialog>
  )
}

type What = "done" | "again" | "move"

/** Plan, move or finish a follow-up and write down what was said, in one step. A finished record only takes a note. */
export function FollowUpDialog<R extends LeadRow>({
  type,
  row,
  today,
  onClose,
  onSaved,
  onPlan,
}: Props<R> & {
  /** Shows the new date behind the popup before the server has answered; call the result with the answer. */
  onPlan: (row: R, nextFollowUp: string | null) => (saved: boolean) => void
}) {
  const { one } = LEAD_WORDS[type]
  const withNote = type !== "candidate"
  const finished = isFinished(row.stageCategory)
  const current = finished ? null : row.nextFollowUp
  const [what, setWhat] = useState<What>(current ? "done" : "move")
  const [date, setDate] = useState("")
  const [note, setNote] = useState("")
  const [marks, setMarks] = useState<FillMarks>({})
  const dateMark = markOf(marks, "date", date)
  const noteMark = markOf(marks, "notes", note)
  const [problem, setProblem] = useState<string | null>(null)
  // Sent: the popup is out of sight while the save is on its way, and comes back with what was typed if it is refused.
  const [sent, setSent] = useState(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const { typed, leave } = useLeave(onClose)

  async function save() {
    const done = !!current && what !== "move"
    // Only a note: the planned date stays as it is.
    const nextDate = askDate ? date || (current ?? "") : ""
    // The one refusal that is easy to run into. Said here, while the popup is still open.
    if (!done && !note.trim() && nextDate === (current ?? ""))
      return setProblem(
        current ? `The follow-up is already on ${formatDate(current)}. Add a note or change the date.` : "Add a note or choose a follow-up date.",
      )
    const next = nextDate || null
    // Stages that are never counted as due leave the menu's number alone.
    const counted = (followableCategories(false) as string[]).includes(row.stageCategory)
    const badge = followUpSaving(counted ? dueChange(current, next, today) : 0)
    const shown = onPlan(row, next)
    setSent(true)
    toast.success(
      done
        ? next
          ? `Done. Next follow-up on ${formatDate(next)}.`
          : "Follow-up done."
        : date
          ? `Follow-up planned for ${formatDate(date)}.`
          : "Note saved.",
      { id: "lead-saved" },
    )
    const r = await answerOf(() => changeLeadFollowUp({ type, id: row.id, version: row.version, done, note, nextDate }))
    badge(r.ok)
    if (r.ok) onSaved({ ...row, ...r.data })
    shown(r.ok)
    if (!r.ok) {
      toast.error(`${row.name}, follow-up: ${r.error}`, { id: "lead-saved", duration: 10_000 })
      if (mounted.current) {
        setSent(false)
        setProblem(r.error)
      }
    } else if (mounted.current) onClose()
  }
  /** A next date in what was said means: done, and follow up again. */
  function fill(values: Record<string, string>, check: string[], back: Record<string, string>) {
    typed()
    const next = { ...values, ...back }
    if (next.date !== undefined) setDate(next.date)
    if (next.notes !== undefined) setNote(next.notes)
    if (values.date && what === "done") setWhat("again")
    else if (back.date === "" && marks.date && what === "again") setWhat("done")
    setMarks(Object.fromEntries(Object.entries(values).map(([name, value]) => [name, { value, check: check.includes(name) }])))
  }
  const late = current ? daysBetween(current, today) : 0
  const askDate = !finished && what !== "done"
  const incomplete = finished ? !note.trim() : what === "again" ? !date : what === "move" && !date && !note.trim()

  return (
    <RecordDialog
      open={!sent}
      size="sm"
      title={finished ? "Add a note" : current ? "Follow-up" : "Plan a follow-up"}
      description={
        current
          ? `${row.name} · ${formatDate(current)}${late > 0 ? ` (${late} ${late === 1 ? "day" : "days"} overdue)` : late === 0 ? " (today)" : ""}`
          : row.name
      }
      onRequestClose={() => void leave()}
    >
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          setProblem(null)
          if (!sent) void save()
        }}
      >
        <DropToFill
          compact
          section="follow_up"
          read={async ({ text }) => {
            const { values, check } = await readFollowUp(text, today)
            const day = finished ? undefined : values.date
            return {
              values: { date: day, notes: withNote ? values.notes?.slice(0, NOTE_LENGTH) : undefined },
              check,
              note: day || withNote ? undefined : "No date was found. Please choose it.",
            }
          }}
          current={{ date, notes: note }}
          onFill={fill}
        />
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
        {askDate && (
          <div data-filled={dateMark} className="grid gap-2">
            <p className="flex items-baseline justify-between gap-2 font-medium">
              When do you want to follow up{current ? " next" : ""}?{dateMark && <FillTag mark={dateMark} />}
            </p>
            <FollowUpDays today={today} date={date} onDate={setDate} />
          </div>
        )}
        {withNote && (
          <div data-filled={noteMark}>
            <Note
              label={
                finished ? (
                  "Note"
                ) : (
                  <>
                    What did you talk about? <Optional />
                  </>
                )
              }
              one={one}
              value={note}
              onChange={(v) => {
                typed()
                setNote(v)
              }}
            />
          </div>
        )}
        <Problem text={problem} />
        <Buttons pending={sent} disabled={incomplete} onCancel={() => void leave()}>
          {finished ? "Save note" : what === "move" ? "Save follow-up" : "Mark as done"}
        </Buttons>
      </form>
    </RecordDialog>
  )
}
