"use client"

import { useRef, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { SearchIcon } from "lucide-react"
import { toast } from "sonner"
import { DayInput } from "@/components/form/day-input"
import { confirmDiscard } from "@/components/form/form-kit"
import { RecordDialog } from "@/components/records/record-dialog"
import { StageBadge } from "@/components/sdk/stage-badge"
import { Button } from "@/components/ui/button"
import { controlClass, textareaClass } from "@/components/ui/control"
import { addDays, daysBetween, formatDate } from "@/lib/dates"
import type { EmployerRow, EmployerStage } from "@/lib/recruitment/employer-view"
import { useAction } from "@/lib/use-action"
import { cn } from "@/lib/utils"
import { createSubmissionAction } from "../recruitment-actions"
import { emptyVacancy, type VacancyFormValues } from "../vacancies/vacancy-form-values"
import { VacancyForm } from "../vacancies/vacancy-forms"
import { changeEmployerStage, findCandidatesForEmployer, saveEmployerFollowUp } from "./actions"
import { employerRecruitmentQuery } from "./employer-detail"

export const CHOICE =
  "flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-border px-3.5 py-2.5 transition-colors hover:bg-accent/60 has-checked:border-primary has-checked:bg-accent has-focus-visible:ring-2 has-focus-visible:ring-ring has-disabled:cursor-default has-disabled:opacity-60 has-disabled:hover:bg-transparent"
export const RADIO = "size-4 shrink-0 accent-primary"
export const Optional = () => <span className="font-normal text-muted-foreground">(optional)</span>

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
    <div className="flex justify-end gap-2 border-t border-border pt-4">
      <Button type="button" size="lg" variant="outline" disabled={pending} onClick={onCancel}>
        Cancel
      </Button>
      <Button type="submit" size="lg" disabled={pending || disabled} aria-busy={pending}>
        {pending ? "Saving…" : children}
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

type Props = {
  employer: EmployerRow
  today: string
  onClose: () => void
}

export function StageDialog({
  employer,
  stages,
  today,
  onClose,
  onSaved,
}: Props & { stages: EmployerStage[]; onSaved: (row: EmployerRow) => void }) {
  const [stageId, setStageId] = useState<number | null>(null)
  const [date, setDate] = useState(today)
  const [reason, setReason] = useState("")
  const [problem, setProblem] = useState<string | null>(null)
  const [pending, run] = useAction()
  const chosen = stages.find((x) => x.id === stageId)
  const ends = chosen?.category === "won" || chosen?.category === "lost"

  return (
    <RecordDialog open size="sm" title="Change stage" description={employer.name} onRequestClose={onClose}>
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          if (!stageId) return
          setProblem(null)
          void run(async () => {
            const r = await changeEmployerStage({ id: employer.id, version: employer.version, stageId, date, reason })
            if (!r.ok) return setProblem(r.error)
            onSaved({ ...employer, ...r.data })
            toast.success(`${employer.name} moved to ${r.data.stage}.`, { id: "employer-saved" })
            onClose()
          })
        }}
      >
        <fieldset className="grid gap-2">
          <legend className="mb-2 font-medium">Where is this employer now?</legend>
          {stages
            .filter((x) => x.isActive || x.id === employer.stageId)
            .map((x) => {
              const now = x.id === employer.stageId
              return (
                <label key={x.id} className={CHOICE}>
                  <input
                    type="radio"
                    name="stage"
                    className={RADIO}
                    value={x.id}
                    checked={x.id === (stageId ?? employer.stageId)}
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
                min={employer.enquiryDate}
                max={today}
                required
              />
            </label>
            {chosen.category === "lost" && (
              <label className="grid gap-1.5">
                <span className="font-medium">
                  Why? <Optional />
                </span>
                <input
                  className={controlClass}
                  value={reason}
                  maxLength={500}
                  placeholder="e.g. Hired through another agency"
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
            )}
            {ends && employer.nextFollowUp && (
              <p className="text-muted-foreground">
                The follow-up on {formatDate(employer.nextFollowUp)} will be removed, because there is nothing left to follow up.
              </p>
            )}
            {ends && employer.openVacancies > 0 && (
              <p className="text-muted-foreground">
                {employer.openVacancies === 1 ? "The open vacancy stays open." : `The ${employer.openVacancies} open vacancies stay open.`}{" "}
                Close
                {employer.openVacancies === 1 ? " it" : " them"} under Vacancies if they stopped hiring.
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

/** Plan, move or finish a follow-up and write down what was said, in one step. An employer that is placed or closed only takes a note. */
export function FollowUpDialog({ employer, today, onClose, onSaved }: Props & { onSaved: (row: EmployerRow) => void }) {
  const finished = employer.stageCategory === "won" || employer.stageCategory === "lost"
  const current = finished ? null : employer.nextFollowUp
  const [what, setWhat] = useState<What>(current ? "done" : "move")
  const [date, setDate] = useState("")
  const [note, setNote] = useState("")
  const [problem, setProblem] = useState<string | null>(null)
  const [pending, run] = useAction()
  const { typed, leave } = useLeave(onClose)
  const late = current ? daysBetween(current, today) : 0
  const askDate = !finished && what !== "done"
  const quick = [
    { label: "Today", date: today },
    { label: "Tomorrow", date: addDays(today, 1) },
    { label: "In 3 days", date: addDays(today, 3) },
    { label: "In a week", date: addDays(today, 7) },
  ]
  const incomplete = finished ? !note.trim() : what === "again" ? !date : what === "move" && !date && !note.trim()

  return (
    <RecordDialog
      open
      size="sm"
      title={finished ? "Add a note" : current ? "Follow-up" : "Plan a follow-up"}
      description={
        current
          ? `${employer.name} · ${formatDate(current)}${late > 0 ? ` (${late} ${late === 1 ? "day" : "days"} overdue)` : late === 0 ? " (today)" : ""}`
          : employer.name
      }
      onRequestClose={() => void leave()}
    >
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          setProblem(null)
          void run(async () => {
            const done = !!current && what !== "move"
            // Only a note: the planned date stays as it is.
            const nextDate = askDate ? date || (current ?? "") : ""
            const r = await saveEmployerFollowUp({ id: employer.id, version: employer.version, done, note, nextDate })
            if (!r.ok) return setProblem(r.error)
            onSaved({ ...employer, ...r.data })
            toast.success(
              done
                ? r.data.nextFollowUp
                  ? `Done. Next follow-up on ${formatDate(r.data.nextFollowUp)}.`
                  : "Follow-up done."
                : date
                  ? `Follow-up planned for ${formatDate(date)}.`
                  : "Note saved.",
              { id: "employer-saved" },
            )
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
        {askDate && (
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
        <label className="grid gap-1.5">
          <span className="font-medium">
            {finished ? "Note" : "What did you talk about?"} {!finished && <Optional />}
          </span>
          <textarea
            className={textareaClass}
            rows={3}
            maxLength={1000}
            value={note}
            placeholder="e.g. Called Anita, she wants three profiles by Friday"
            onChange={(e) => {
              typed()
              setNote(e.target.value)
            }}
          />
          <span className="text-caption text-muted-foreground">
            Kept in the employer&apos;s history with today&apos;s date and your name.
          </span>
        </label>
        <Problem text={problem} />
        <Buttons pending={pending} disabled={incomplete} onCancel={() => void leave()}>
          {finished ? "Save note" : what === "move" ? "Save follow-up" : "Mark as done"}
        </Buttons>
      </form>
    </RecordDialog>
  )
}

/** Add or edit one role this employer is hiring for. */
export function VacancyDialog({
  employer,
  vacancy,
  onClose,
  onSaved,
}: Omit<Props, "today"> & { vacancy?: VacancyFormValues; onSaved: () => void }) {
  const { typed, leave } = useLeave(onClose)
  return (
    <RecordDialog
      open
      size="sm"
      title={vacancy ? "Edit vacancy" : "Add a vacancy"}
      description={employer.name}
      onRequestClose={() => void leave()}
    >
      <div onInput={typed}>
        <VacancyForm
          fixedEmployer
          employers={[{ id: employer.id, name: employer.name }]}
          initial={vacancy ?? { ...emptyVacancy(employer.id), location: employer.location ?? "" }}
          submitLabel={vacancy ? "Save changes" : "Add vacancy"}
          onCancel={() => void leave()}
          onSaved={() => {
            onSaved()
            onClose()
          }}
        />
      </div>
    </RecordDialog>
  )
}

type SharedPanel = Extract<Awaited<ReturnType<typeof createSubmissionAction>>, { ok: true }>["data"]
export type SharedCv = { id: string; candidateName: string; panel: SharedPanel["panel"] }

/**
 * Share a candidate's CV with this employer: pick the vacancy, then one of the best matches or anyone found by name.
 * From the Vacancies page the vacancy (`vacancy`), and for a suggestion the candidate too, are already known and not asked for.
 */
export function ConnectDialog({
  employer,
  vacancyId: initialVacancy,
  vacancy,
  candidate,
  today,
  onClose,
  onSaved,
}: Omit<Props, "employer"> & {
  employer: Pick<EmployerRow, "id" | "name">
  vacancyId?: string
  vacancy?: { id: string; title: string }
  candidate?: { id: string; name: string }
  onSaved: (shared: SharedCv) => void
}) {
  const recruitment = useQuery({ ...employerRecruitmentQuery(employer.id), enabled: !vacancy })
  const open = (recruitment.data?.vacancies ?? []).filter((v) => v.status === "open")
  // Undefined until something is chosen: the first open vacancy is then the likely one.
  const [picked, setPicked] = useState(initialVacancy)
  const vacancyId = vacancy?.id ?? picked ?? open[0]?.id ?? ""
  const [text, setText] = useState("")
  const [search, setSearch] = useState("")
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const [candidateId, setCandidateId] = useState<string | null>(null)
  const [sharedDate, setSharedDate] = useState(today)
  const [problem, setProblem] = useState<string | null>(null)
  const [pending, run] = useAction()
  const submissionKey = useRef<string>(undefined)
  const choices = useQuery({
    queryKey: ["employer-candidate-choices", employer.id, vacancyId, search],
    queryFn: async () => {
      const r = await findCandidatesForEmployer({ employerLeadId: employer.id, vacancyId, search })
      if (!r.ok) throw new Error(r.error)
      return r.data
    },
    enabled: !candidate && (!!vacancy || !recruitment.isPending),
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  })
  const found = choices.data?.candidates ?? []
  const chosen = candidate ?? found.find((c) => c.id === candidateId)
  const heading = search ? "Search results" : choices.data?.suggested ? "Best matches" : "Newest candidates"

  return (
    <RecordDialog
      open
      size="sm"
      title={candidate ? `Share the CV of ${candidate.name}` : vacancy ? "Share a CV" : "Connect a candidate"}
      description={vacancy ? `${vacancy.title} at ${employer.name}` : `Records that a CV was shared with ${employer.name}.`}
      onRequestClose={onClose}
    >
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          if (!chosen) return
          setProblem(null)
          void run(async () => {
            const r = await createSubmissionAction({
              candidateLeadId: chosen.id,
              employerLeadId: employer.id,
              vacancyId,
              sharedDate,
              submissionKey: (submissionKey.current ??= crypto.randomUUID()),
            })
            if (!r.ok) return setProblem(r.error)
            toast.success(vacancy ? `CV of ${chosen.name} shared for ${vacancy.title}.` : `${chosen.name} connected to ${employer.name}.`, {
              id: "employer-saved",
            })
            onSaved({ id: r.data.id, candidateName: chosen.name, panel: r.data.panel })
            onClose()
          })
        }}
      >
        {!vacancy && (
          <label className="grid gap-1.5">
            <span className="font-medium">For which vacancy?</span>
            <select
              className={controlClass}
              value={vacancyId}
              disabled={recruitment.isPending}
              onChange={(e) => {
                setPicked(e.target.value)
                setCandidateId(null)
                submissionKey.current = undefined
              }}
            >
              {open.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.title}
                  {v.location ? ` (${v.location})` : ""}
                </option>
              ))}
              <option value="">No specific vacancy</option>
            </select>
          </label>
        )}
        {!candidate && (
          <div className="grid gap-2">
            <label htmlFor="connect-search" className="font-medium">
              Which candidate?
            </label>
            <div className="relative">
              <SearchIcon
                aria-hidden
                className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
              />
              <input
                id="connect-search"
                type="search"
                autoComplete="off"
                className={cn(controlClass, "ps-10")}
                placeholder="Search by name, phone, position…"
                value={text}
                // Enter searches at once; it must not submit the candidate chosen before.
                onKeyDown={(e) => {
                  if (e.key !== "Enter") return
                  e.preventDefault()
                  clearTimeout(timer.current)
                  setSearch(text.trim())
                }}
                onChange={(e) => {
                  const next = e.target.value
                  setText(next)
                  clearTimeout(timer.current)
                  timer.current = setTimeout(() => setSearch(next.trim()), 300)
                }}
              />
            </div>
            <fieldset aria-busy={choices.isFetching || undefined} className="grid gap-2">
              <legend className="mb-2 text-caption text-muted-foreground">{choices.isPending ? "Looking for candidates…" : heading}</legend>
              {choices.isError ? (
                <p className="text-muted-foreground">
                  The candidates could not be loaded.{" "}
                  <button type="button" className="font-medium text-primary underline" onClick={() => void choices.refetch()}>
                    Try again
                  </button>
                </p>
              ) : (
                !choices.isPending &&
                !found.length && (
                  <p className="text-muted-foreground">
                    {search
                      ? "No candidate found who is not connected already. Try another name or number."
                      : "No matching candidate yet. Search by name to pick one yourself."}
                  </p>
                )
              )}
              {found.map((c) => (
                <label key={c.id} className={CHOICE}>
                  <input
                    type="radio"
                    name="candidate"
                    className={RADIO}
                    checked={candidateId === c.id}
                    onChange={() => {
                      setCandidateId(c.id)
                      submissionKey.current = undefined
                    }}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium [overflow-wrap:anywhere]">{c.name}</span>
                    <span className="block text-caption text-muted-foreground">
                      {c.reasons.length ? c.reasons.join(" · ") : [c.jobRole, c.location].filter(Boolean).join(" · ") || "No position added"}
                    </span>
                  </span>
                  <StageBadge label={c.stage} category={c.stageCategory} />
                </label>
              ))}
            </fieldset>
          </div>
        )}
        {chosen && (
          <label className="grid gap-1.5">
            <span className="font-medium">CV shared on</span>
            <DayInput aria-label="CV shared on" className={controlClass} value={sharedDate} onChange={setSharedDate} max={today} required />
          </label>
        )}
        {vacancy && (
          <p className="text-muted-foreground">Nothing is sent from here. Send the CV to the employer yourself; this keeps track of it.</p>
        )}
        <Problem text={problem} />
        <Buttons pending={pending} disabled={!chosen || !sharedDate} onCancel={onClose}>
          {vacancy ? "Record CV shared" : "Connect candidate"}
        </Buttons>
      </form>
    </RecordDialog>
  )
}
