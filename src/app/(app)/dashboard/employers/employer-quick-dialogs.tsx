"use client"

import { useRef, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { SearchIcon } from "lucide-react"
import { toast } from "sonner"
import { DayInput } from "@/components/form/day-input"
import { RecordDialog } from "@/components/records/record-dialog"
import { StageBadge } from "@/components/sdk/stage-badge"
import { controlClass } from "@/components/ui/control"
import type { EmployerRow } from "@/lib/recruitment/employer-view"
import { useAction } from "@/lib/use-action"
import { cn } from "@/lib/utils"
import { Buttons, CHOICE, Problem, RADIO, useLeave } from "../leads/lead-dialogs"
import { createSubmissionAction } from "../recruitment-actions"
import { emptyVacancy, type VacancyFormValues } from "../vacancies/vacancy-form-values"
import { VacancyForm } from "../vacancies/vacancy-forms"
import { findCandidatesForEmployer } from "./actions"
import { employerRecruitmentQuery } from "./employer-detail"

export { Buttons, CHOICE, Optional, Problem, RADIO, useLeave } from "../leads/lead-dialogs"

type Props = {
  employer: EmployerRow
  today: string
  onClose: () => void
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
                      {c.reasons.length
                        ? c.reasons.join(" · ")
                        : [c.jobRole, c.location].filter(Boolean).join(" · ") || "No position added"}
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
