"use client"

import Link from "next/link"
import { ArrowRightIcon, CheckIcon, ClockIcon, PencilIcon, UserPlusIcon } from "lucide-react"
import { RecordDialog } from "@/components/records/record-dialog"
import { Facts } from "@/components/records/record-parts"
import { StageBadge } from "@/components/sdk/stage-badge"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { formatDate } from "@/lib/dates"
import {
  CANDIDATE_STEP_LABEL,
  CANDIDATE_STEPS,
  candidateStatus,
  candidateStep,
  nextStep,
  stepCounts,
  vacancyState,
  type VacancyCandidate,
} from "@/lib/recruitment/vacancy-view"
import { cn } from "@/lib/utils"
import { useVacancyStatus, VacancyDeleteButton, VacancyStatusButton } from "./vacancy-forms"
import { FilledBar, VacancyStatePill, type VacancyRow } from "./vacancy-parts"

const LINK = "rounded-sm text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
const candidateHref = (id: string) => `/dashboard/candidates?scope=all&lead=${id}`

/** One vacancy: what to do next, the candidates, who else would suit, and the job itself. */
export function VacancyProfile({
  row,
  open,
  today,
  canEdit,
  canDelete,
  onClose,
  onEdit,
  onShare,
  onUpdate,
  onDeleted,
}: {
  /** Null = this vacancy does not exist (any more). */
  row: VacancyRow | null
  /** False while a dialog opened from here is on screen; this one comes back after it. */
  open: boolean
  today: string
  canEdit: boolean
  canDelete: boolean
  onClose: () => void
  onEdit: () => void
  onShare: (candidate?: { id: string; name: string }) => void
  onUpdate: (candidate: VacancyCandidate) => void
  onDeleted: () => void
}) {
  if (!row)
    return (
      <RecordDialog open={open} size="sm" title="Vacancy not found" onRequestClose={onClose}>
        <p className="text-muted-foreground">This vacancy could not be found. It may have been deleted.</p>
      </RecordDialog>
    )
  const editable = canEdit && !row.employerArchived
  const isOpen = row.status === "open"
  const counts = stepCounts(row.candidates)
  const state = vacancyState(row, counts)
  const suggestions = row.suggestions?.filter((x) => !row.candidates.some((c) => c.candidateLeadId === x.candidateId))

  return (
    <RecordDialog
      open={open}
      onRequestClose={onClose}
      title={row.title}
      description={
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <VacancyStatePill state={state} />
          {row.employerArchived && <Badge variant="outline">Employer archived</Badge>}
          <span>
            <Link href={`/dashboard/employers?lead=${row.employerLeadId}`} className={LINK}>
              {row.employerName}
            </Link>
            {row.location && ` · ${row.location}`}
          </span>
        </span>
      }
      toolbar={
        editable ? (
          <div className="flex flex-wrap gap-2">
            {isOpen && (
              <Button size="sm" variant="outline" onClick={() => onShare()}>
                <UserPlusIcon />
                Share a CV
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={onEdit}>
              <PencilIcon />
              Edit
            </Button>
            <VacancyStatusButton id={row.id} status={row.status} title={row.title} />
          </div>
        ) : undefined
      }
      scrollKey={row.id}
    >
      <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_15rem] md:gap-8">
        <div className="min-w-0 space-y-6">
          {isOpen && <NextStepCard row={row} today={today} canEdit={editable} onShare={onShare} onUpdate={onUpdate} />}

          <section aria-label="Candidates">
            <h3 className="mb-3 text-label font-semibold">Candidates</h3>
            <ol aria-label="Progress" className="mb-3 grid grid-cols-4 overflow-hidden rounded-xl border border-border">
              {CANDIDATE_STEPS.map((step) => (
                <li
                  key={step}
                  className={cn(
                    "border-border px-2 py-2.5 text-center not-first:border-s",
                    counts[step] ? "bg-accent text-primary" : "text-muted-foreground",
                  )}
                >
                  <span className="block text-lg leading-6 font-semibold tabular-nums">{counts[step]}</span>
                  <span className="block text-xs">{CANDIDATE_STEP_LABEL[step]}</span>
                </li>
              ))}
            </ol>
            {row.candidates.length ? (
              <ul className="divide-y divide-border">
                {row.candidates.map((c) => (
                  <CandidateItem key={c.id} candidate={c} onUpdate={editable ? () => onUpdate(c) : undefined} />
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground">No CVs shared for this vacancy yet.</p>
            )}
          </section>

          {isOpen && (
            <section aria-label="Suitable candidates" className="border-t border-border pt-5">
              <h3 className="text-label font-semibold">Suitable candidates</h3>
              <p className="mb-2 text-caption text-muted-foreground">From your candidate list, by role, skills and location.</p>
              {!suggestions ? (
                <p role="status" className="text-muted-foreground">
                  Looking for suitable candidates…
                </p>
              ) : suggestions.length ? (
                <ul className="divide-y divide-border">
                  {suggestions.map((x) => (
                    <li key={x.candidateId} className="flex items-center gap-3 py-3">
                      <div className="min-w-0 flex-1">
                        <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <Link href={candidateHref(x.candidateId)} className={cn(LINK, "font-medium [overflow-wrap:anywhere]")}>
                            {x.name}
                          </Link>
                          <Badge variant="secondary">{x.score}% match</Badge>
                        </p>
                        <p className="mt-0.5 text-caption text-muted-foreground [overflow-wrap:anywhere]">
                          {[x.jobRole, x.location, ...x.reasons].filter(Boolean).join(" · ")}
                        </p>
                      </div>
                      {editable && (
                        <Button
                          size="sm"
                          variant="outline"
                          aria-label={`Share the CV of ${x.name}`}
                          onClick={() => onShare({ id: x.candidateId, name: x.name })}
                        >
                          Share CV
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-muted-foreground">
                  {row.candidates.length ? "Nobody else matches yet." : "No match yet."}{" "}
                  {editable && !row.requirements
                    ? "Add what the employer is looking for to get better suggestions."
                    : "New candidates are checked automatically."}
                </p>
              )}
            </section>
          )}
        </div>

        <aside aria-label="About this vacancy" className="min-w-0 space-y-5 max-md:border-t max-md:border-border max-md:pt-5 md:border-s md:border-border md:ps-6">
          <h3 className="text-label font-semibold">About this vacancy</h3>
          <FilledBar joined={counts.joined} positions={row.positions} />
          <div>
            <p className="text-caption text-muted-foreground">What they are looking for</p>
            {row.requirements ? (
              <p className="mt-0.5 whitespace-pre-wrap [overflow-wrap:anywhere]">{row.requirements}</p>
            ) : (
              <p className="mt-0.5 text-muted-foreground">Not added</p>
            )}
          </div>
          <div className="[&>dl]:sm:grid-cols-1">
            <Facts
              hideEmpty
              items={[
                { label: "Location", value: row.location },
                { label: "Opened", value: formatDate(row.openedDate) },
                { label: "Closed", value: row.closedDate && formatDate(row.closedDate) },
              ]}
            />
          </div>
          {canEdit && row.employerArchived && (
            <p className="text-muted-foreground">
              This employer is archived, so its vacancies stay closed. Restore the employer from Archived records to reopen them.
            </p>
          )}
          {canDelete && !isOpen && (
            <VacancyDeleteButton id={row.id} status={row.status} title={row.title} sharedCvs={row.candidates.length} onDone={onDeleted} />
          )}
        </aside>
      </div>
    </RecordDialog>
  )
}

function NextStepCard({
  row,
  today,
  canEdit,
  onShare,
  onUpdate,
}: {
  row: VacancyRow
  today: string
  canEdit: boolean
  onShare: () => void
  onUpdate: (candidate: VacancyCandidate) => void
}) {
  const { pending, change } = useVacancyStatus({ id: row.id, status: row.status })
  const next = nextStep(row, row.candidates, today)
  // One candidate it is about: update them right here. Several: their own Update buttons are just below.
  const only = next.kind === "update" && next.about?.length === 1 ? next.about[0] : null
  const Icon = next.waiting ? ClockIcon : next.kind === "close" ? CheckIcon : ArrowRightIcon
  return (
    <section aria-label="Next step" className="flex flex-wrap items-center gap-3 rounded-xl bg-accent p-4">
      <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground">
        <Icon className="size-4" />
      </span>
      <div className="min-w-0 flex-1 basis-40">
        <p className="text-caption text-muted-foreground">{next.waiting ? "Coming up" : "Next step"}</p>
        <p className="font-medium [overflow-wrap:anywhere]">{next.text}</p>
      </div>
      {canEdit && next.kind === "share" && (
        <Button size="sm" onClick={() => onShare()}>
          Choose a candidate
        </Button>
      )}
      {canEdit && only && (
        <Button size="sm" onClick={() => onUpdate(only)}>
          Update
        </Button>
      )}
      {canEdit && next.kind === "close" && (
        <Button size="sm" disabled={pending} onClick={() => void change()}>
          {pending ? "Saving…" : "Close it"}
        </Button>
      )}
    </section>
  )
}

function CandidateItem({ candidate: c, onUpdate }: { candidate: VacancyCandidate; onUpdate?: () => void }) {
  const step = candidateStep(c)
  return (
    <li className="flex items-center gap-3 py-3">
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Link href={candidateHref(c.candidateLeadId)} className={cn(LINK, "font-medium [overflow-wrap:anywhere]")}>
            {c.candidateName}
          </Link>
          <StageBadge label={candidateStatus(c)} category={step === "joined" ? "won" : step === "out" ? "lost" : "open"} />
        </p>
        <p className="mt-0.5 text-caption text-muted-foreground [overflow-wrap:anywhere]">
          {[`CV shared ${formatDate(c.sharedDate)}`, c.interviewDate && `Interview ${formatDate(c.interviewDate)}`, c.notes]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
      {onUpdate && (
        <Button size="sm" variant="outline" aria-label={`Update ${c.candidateName}`} onClick={onUpdate}>
          Update
        </Button>
      )}
    </li>
  )
}
