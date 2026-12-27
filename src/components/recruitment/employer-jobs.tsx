"use client"

import { useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Button } from "@ui-sdk/react/button"
import { ChevronRightIcon, PlusIcon } from "lucide-react"
import { employerRecruitmentQuery, type EmployerRecruitment } from "@/app/(app)/dashboard/employers/employer-detail"
import { VacancyEditor } from "@/app/(app)/dashboard/vacancies/vacancy-dialogs"
import { editValues, emptyVacancy } from "@/app/(app)/dashboard/vacancies/vacancy-form-values"
import { FilledBar, VacancyStatePill, type VacancyRow } from "@/app/(app)/dashboard/vacancies/vacancy-parts"
import { LoadingTimeoutNotice } from "@/components/loading-timeout"
import { RecordAvatar } from "@/components/records/record-parts"
import { buttonVariants } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { today as todayFn } from "@/lib/dates"
import { nextStep, stepCounts, vacancyState, type VacancyCandidate } from "@/lib/recruitment/vacancy-view"
import { cn } from "@/lib/utils"
import { SearchBox, SharedOn, useCandidateSearch } from "./candidate-search"
import { JobDialog } from "./job-dialog"
import { ShareDetails } from "./share-details"
import { ShareItem } from "./share-item"
import { useShares } from "./use-shares"

type Employer = { id: string; name: string; location?: string | null }

/** An employer's vacancies, each opening its hiring board, and the CVs it got without a vacancy. */
export function EmployerJobs({
  employer,
  canEdit,
  canDelete,
  adding,
  onAdding,
  onChanged,
}: {
  employer: Employer
  canEdit: boolean
  canDelete: boolean
  /** The form for a new vacancy is open: also from the employer's row. */
  adding: boolean
  onAdding: (open: boolean) => void
  /** Something here was saved: the list behind is read again. */
  onChanged: () => void
}) {
  const client = useQueryClient()
  const [today] = useState(() => todayFn())
  const [openId, setOpenId] = useState<string | null>(null)
  const [changing, setChanging] = useState<VacancyRow | null>(null)
  const [detailsId, setDetailsId] = useState<string | null>(null)
  const query = useQuery(employerRecruitmentQuery(employer.id))
  const keep = (share: VacancyCandidate) => {
    const saved = share as VacancyCandidate & EmployerRecruitment["submissions"][number]
    client.setQueryData(
      employerRecruitmentQuery(employer.id).queryKey,
      (d) => d && ({ ...d, submissions: [saved, ...d.submissions.filter((x) => x.id !== saved.id)] } as EmployerRecruitment),
    )
  }
  const shares = useShares(keep)
  if (query.isPending)
    return (
      <div className="wait-in space-y-3" aria-busy="true" aria-label="Loading vacancies">
        <LoadingTimeoutNotice onRetry={() => void query.refetch({ cancelRefetch: true })} />
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-20 w-full" />
      </div>
    )
  if (!query.data)
    return (
      <div className="space-y-3">
        <p className="text-muted-foreground">The vacancies could not be loaded. Check your connection and try again.</p>
        <Button className={buttonVariants({ size: "sm", variant: "outline" })} onClick={() => void query.refetch()}>
          Try again
        </Button>
      </div>
    )
  const { vacancies, submissions, schemaMissing } = query.data
  if (schemaMissing) return <p className="text-muted-foreground">Vacancies are not set up in this workspace yet. Ask your administrator.</p>

  const rows = vacancies
    .map(
      (v): VacancyRow => ({
        id: v.id,
        employerLeadId: v.employerLeadId,
        employerName: employer.name,
        employerArchived: v.employerArchived,
        title: v.title,
        positions: v.positions,
        location: v.location ?? "",
        status: v.status,
        requirements: v.requirements ?? "",
        openedDate: v.openedDate,
        closedDate: v.closedDate ?? "",
        updatedAt: v.updatedAt,
        candidates: submissions.filter((x) => x.vacancyId === v.id && !x.candidateArchived),
      }),
    )
    // Open ones first; the server already sends each group newest first.
    .sort((a, b) => Number(b.status === "open") - Number(a.status === "open"))
  const others = submissions.filter((x) => !x.vacancyId || x.candidateArchived)
  const opened = rows.find((r) => r.id === openId) ?? null
  const editing = canEdit && (adding || !!changing)
  const stopEditing = () => {
    onAdding(false)
    setChanging(null)
  }
  const details = submissions.find((x) => x.id === detailsId)

  return (
    <div className="space-y-6">
      <section aria-label="Vacancies">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-label">Vacancies</h3>
          {canEdit && rows.length > 0 && (
            <Button className={buttonVariants({ size: "sm", variant: "outline" })} onClick={() => onAdding(true)}>
              <PlusIcon />
              Add vacancy
            </Button>
          )}
        </div>
        {rows.length ? (
          <ul className="grid gap-2">
            {rows.map((r) => {
              const counts = stepCounts(r.candidates)
              const next = nextStep(r, r.candidates, today)
              return (
                <li key={r.id}>
                  <Button
                    className="grid w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 rounded-xl border border-border p-4 text-left transition-colors outline-none hover:bg-accent/40 focus-visible:ring-3 focus-visible:ring-ring/45 sm:grid-cols-[minmax(0,1fr)_8rem_auto]"
                    onClick={() => setOpenId(r.id)}
                  >
                    <span className="min-w-0">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="font-medium [overflow-wrap:anywhere]">{r.title}</span>
                        <VacancyStatePill state={vacancyState(r, counts)} />
                      </span>
                      {r.status === "open" && (
                        <span className={cn("mt-1 block text-body-sm", next.waiting ? "text-muted-foreground" : "text-primary")}>
                          {next.text}
                        </span>
                      )}
                    </span>
                    <span className="max-sm:order-3 max-sm:col-span-2">
                      <FilledBar counts={counts} positions={r.positions} />
                    </span>
                    <ChevronRightIcon aria-hidden className="size-4 text-muted-foreground" />
                  </Button>
                </li>
              )
            })}
          </ul>
        ) : (
          <div className="grid justify-items-start gap-3 rounded-xl border border-dashed border-input p-5">
            <p className="text-muted-foreground">
              {canEdit
                ? "No vacancies yet. Add the first job this employer wants to fill, and matching candidates show up by themselves."
                : "No vacancies yet."}
            </p>
            {canEdit && (
              <Button className={buttonVariants({ size: "sm" })} onClick={() => onAdding(true)}>
                <PlusIcon />
                Add vacancy
              </Button>
            )}
          </div>
        )}
      </section>

      {(others.length > 0 || canEdit) && (
        <section aria-label="Without a vacancy" className="border-t border-border pt-5">
          <h3 className="text-label">CVs shared without a vacancy</h3>
          {others.length > 0 && (
            <ul className="divide-y divide-border">
              {others.map((x) => (
                <ShareItem
                  key={x.id}
                  share={x}
                  title={x.candidateName}
                  sub={x.vacancyTitle}
                  href={x.candidateArchived ? undefined : `/dashboard/candidates?scope=all&lead=${x.candidateLeadId}`}
                  archived={x.candidateArchived ? "candidate" : null}
                  today={today}
                  shares={shares}
                  canEdit={canEdit}
                  onDetails={() => setDetailsId(x.id)}
                />
              ))}
            </ul>
          )}
          {canEdit && <ShareWithout employer={employer} today={today} shares={shares} />}
        </section>
      )}

      {opened && (
        <JobDialog
          key={opened.id}
          row={opened}
          open={!editing}
          today={today}
          canEdit={canEdit}
          canDelete={canDelete}
          onClose={() => setOpenId(null)}
          onEdit={() => setChanging(opened)}
          onSaved={keep}
          onStatus={onChanged}
          onDeleted={() => {
            setOpenId(null)
            onChanged()
          }}
        />
      )}
      {editing && (
        <VacancyEditor
          fixedEmployer
          employers={[employer]}
          initial={changing ? editValues(changing) : { ...emptyVacancy(employer.id), location: employer.location ?? "" }}
          employerName={employer.name}
          onClose={stopEditing}
          onSaved={(v) => {
            stopEditing()
            // Straight to its board, where the matches are. It opens as soon as the list has it.
            setOpenId(v.id)
            onChanged()
          }}
        />
      )}
      {details && (
        <ShareDetails share={details} title={details.vacancyTitle ?? employer.name} shares={shares} onClose={() => setDetailsId(null)} />
      )}
    </div>
  )
}

/** Search first: without a vacancy there is nothing to match against. */
function ShareWithout({ employer, today, shares }: { employer: Employer; today: string; shares: ReturnType<typeof useShares> }) {
  const [sharedDate, setSharedDate] = useState(today)
  const people = useCandidateSearch(employer.id, "")
  return (
    <div className="mt-3 grid gap-2">
      <SearchBox
        label="Share a CV without a vacancy"
        placeholder="Search a candidate to share…"
        value={people.text}
        onChange={people.setText}
      />
      {people.text.trim() && (
        <>
          <SharedOn date={sharedDate} today={today} onChange={setSharedDate} />
          {people.found.length ? (
            <ul className="divide-y divide-border">
              {people.found.map((c) => (
                <li key={c.id} className="flex items-center gap-3 py-2.5">
                  <RecordAvatar name={c.name} size="sm" />
                  <div className="min-w-0 flex-1">
                    <p className="font-medium [overflow-wrap:anywhere]">{c.name}</p>
                    <p className="text-caption text-muted-foreground">{[c.jobRole, c.location, c.stage].filter(Boolean).join(" · ")}</p>
                  </div>
                  <Button
                    aria-label={`Share the CV of ${c.name}`}
                    disabled={shares.busy.has(`${c.id}:${employer.id}:`)}
                    className={buttonVariants({ size: "sm", variant: "outline" })}
                    onClick={async () => {
                      await shares.share({ candidate: c, employerLeadId: employer.id, vacancyId: "", sharedDate, label: employer.name })
                      people.setText("")
                    }}
                  >
                    Share CV
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p role="status" className="text-muted-foreground">
              {people.waiting ? "Looking for candidates…" : "Nobody found who is not shared already. Try another name or number."}
            </p>
          )}
        </>
      )}
    </div>
  )
}
