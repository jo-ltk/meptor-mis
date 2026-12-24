"use client"

import Link from "next/link"
import { useQuery } from "@tanstack/react-query"
import { PencilIcon, PlusIcon, UserPlusIcon } from "lucide-react"
import { LoadingTimeoutNotice } from "@/components/loading-timeout"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { formatDate } from "@/lib/dates"
import { VACANCY_STATUS_LABEL, type VacancyStatus } from "@/lib/domain"
import { SubmissionRow } from "../recruitment-panel"
import type { VacancyFormValues } from "../vacancies/vacancy-form-values"
import { VacancyDeleteButton, VacancyStatusButton } from "../vacancies/vacancy-forms"
import { employerRecruitmentQuery } from "./employer-detail"

/** What the employer is hiring for, and the candidates connected to each role. */
export function EmployerVacancies({
  employerId,
  canEdit,
  canDelete,
  onVacancy,
  onConnect,
  onChanged,
}: {
  employerId: string
  canEdit: boolean
  /** Administrators: a closed vacancy can be deleted. */
  canDelete: boolean
  onVacancy: (vacancy?: VacancyFormValues) => void
  onConnect: (vacancyId?: string) => void
  /** Something here was saved: this data and the list behind are read again. */
  onChanged: () => void
}) {
  const query = useQuery(employerRecruitmentQuery(employerId))
  if (query.isPending)
    return (
      <div className="space-y-3" aria-busy="true" aria-label="Loading vacancies">
        <LoadingTimeoutNotice onRetry={() => void query.refetch({ cancelRefetch: true })} />
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-20 w-full" />
      </div>
    )
  if (!query.data)
    return (
      <div className="space-y-3">
        <p className="text-muted-foreground">The vacancies could not be loaded. Check your connection and try again.</p>
        <Button size="sm" variant="outline" onClick={() => void query.refetch()}>
          Try again
        </Button>
      </div>
    )
  const { vacancies, submissions, schemaMissing } = query.data
  if (schemaMissing) return <p className="text-muted-foreground">Vacancies are not set up in this workspace yet. Ask your administrator.</p>
  // Open roles first; the server already sends each group newest first.
  const ordered = [...vacancies.filter((v) => v.status === "open"), ...vacancies.filter((v) => v.status !== "open")]

  return (
    <div className="space-y-6">
      <section aria-label="Vacancies">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-label font-semibold">Vacancies</h3>
          {canEdit && (
            <Button size="sm" variant="outline" onClick={() => onVacancy()}>
              <PlusIcon />
              Add vacancy
            </Button>
          )}
        </div>
        {ordered.length ? (
          <ul className="space-y-3">
            {ordered.map((v) => {
              const shared = submissions.filter((x) => x.vacancyId === v.id).length
              return (
                <li key={v.id} className="rounded-xl border border-border p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium [overflow-wrap:anywhere]">{v.title}</span>
                    <Badge variant={v.status === "open" ? "secondary" : "outline"}>
                      {VACANCY_STATUS_LABEL[v.status as VacancyStatus] ?? v.status}
                    </Badge>
                  </div>
                  <p className="mt-1 text-body-sm text-muted-foreground">
                    {[
                      `${v.positions} position${v.positions === 1 ? "" : "s"}`,
                      v.location,
                      `${shared} candidate${shared === 1 ? "" : "s"} connected`,
                      v.closedDate ? `closed ${formatDate(v.closedDate)}` : `opened ${formatDate(v.openedDate)}`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  {v.requirements && <p className="mt-2 whitespace-pre-wrap [overflow-wrap:anywhere]">{v.requirements}</p>}
                  {canEdit && (
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      {v.status === "open" && (
                        <Button size="sm" onClick={() => onConnect(v.id)} aria-label={`Connect a candidate to ${v.title}`}>
                          <UserPlusIcon />
                          Connect candidate
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        aria-label={`Edit vacancy ${v.title}`}
                        onClick={() =>
                          onVacancy({
                            id: v.id,
                            employerLeadId: v.employerLeadId,
                            title: v.title,
                            positions: v.positions,
                            location: v.location ?? "",
                            status: v.status,
                            requirements: v.requirements ?? "",
                            openedDate: v.openedDate,
                            closedDate: v.closedDate ?? "",
                          })
                        }
                      >
                        <PencilIcon />
                        Edit
                      </Button>
                      <VacancyStatusButton id={v.id} status={v.status} title={v.title} onDone={onChanged} />
                      {canDelete && v.status === "closed" && (
                        <VacancyDeleteButton id={v.id} status={v.status} title={v.title} sharedCvs={shared} onDone={onChanged} />
                      )}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        ) : (
          <p className="text-muted-foreground">
            {canEdit ? "No vacancies yet. Add the first role this employer is hiring for." : "No vacancies yet."}
          </p>
        )}
      </section>

      <section aria-label="Connected candidates" className="border-t border-border pt-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-label font-semibold">Connected candidates</h3>
          {canEdit && (
            <Button size="sm" variant="outline" onClick={() => onConnect()}>
              <UserPlusIcon />
              Connect candidate
            </Button>
          )}
        </div>
        {submissions.length ? (
          <ul className="space-y-2">
            {submissions.map((x) => (
              <SubmissionRow
                key={`${x.id}-${x.updatedAt}`}
                x={{ ...x, employerName: "" }}
                nameHref={x.candidateArchived ? undefined : `/dashboard/candidates?lead=${x.candidateLeadId}`}
                canEdit={canEdit}
                onSaved={onChanged}
              />
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">No CVs have been shared with this employer yet.</p>
        )}
      </section>

      <Link
        href={`/dashboard/vacancies?employer=${encodeURIComponent(employerId)}`}
        className="inline-block rounded-sm text-sm font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
      >
        Open on the Vacancies page
      </Link>
    </div>
  )
}
