"use client"

import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Button } from "@ui-sdk/react/button"
import { BriefcaseIcon } from "lucide-react"
import { getCandidateRecruitment } from "@/app/(app)/dashboard/recruitment-actions"
import { LoadingTimeoutNotice } from "@/components/loading-timeout"
import { buttonVariants } from "@/components/ui/button"
import { today as todayFn } from "@/lib/dates"
import { candidateStep, inProgress, stepCounts } from "@/lib/recruitment/vacancy-view"
import { SearchBox, SharedOn } from "./candidate-search"
import { ShareDetails } from "./share-details"
import { ShareItem } from "./share-item"
import { useShares } from "./use-shares"

type Job = { key: string; title: string; sub: string; employerLeadId: string; vacancyId: string }
const SHOWN = 6
const place = (n: number) => `${n} position${n === 1 ? "" : "s"}`

/** A candidate's jobs: where each shared CV is, the jobs that suit them, and any other job or employer by name. */
export function CandidateJobs({
  candidateId,
  name,
  canEdit,
  detailsId,
  onDetails,
}: {
  candidateId: string
  name: string
  canEdit: boolean
  /** The shared CV whose details are open. */
  detailsId: string | null
  onDetails: (id: string | null) => void
}) {
  const [today] = useState(() => todayFn())
  const [sharedDate, setSharedDate] = useState(today)
  const [text, setText] = useState("")
  const shares = useShares(() => setText(""))
  const query = useQuery({
    queryKey: ["candidate-recruitment", candidateId],
    queryFn: async () => {
      const r = await getCandidateRecruitment(candidateId)
      if (!r.ok) throw new Error(r.error)
      return r.data
    },
    staleTime: 30_000,
  })
  if (query.isPending)
    return (
      <div className="space-y-2">
        <p className="text-muted-foreground">Loading jobs…</p>
        <LoadingTimeoutNotice onRetry={() => void query.refetch({ cancelRefetch: true })} />
      </div>
    )
  if (!query.data)
    return (
      <div className="space-y-2">
        <p className="text-muted-foreground">The jobs could not be loaded. Check your connection and try again.</p>
        <Button className={buttonVariants({ size: "sm", variant: "outline" })} onClick={() => void query.refetch()}>
          Try again
        </Button>
      </div>
    )
  const { submissions, suggestions, openVacancies, employers, more } = query.data
  const all = submissions.map((x) => ({ ...x, candidateName: name }))
  const over = (x: (typeof all)[number]) => candidateStep(x) === "out" || x.candidateArchived || x.employerArchived
  const details = all.find((x) => x.id === detailsId)

  const taken = new Set(all.map((x) => x.vacancyId ?? x.employerLeadId))
  const jobs: Job[] = openVacancies
    .filter((v) => !taken.has(v.id))
    .map((v) => ({
      key: v.id,
      title: v.title,
      sub: [v.employerName, v.location, place(v.positions)].filter(Boolean).join(" · "),
      employerLeadId: v.employerLeadId,
      vacancyId: v.id,
    }))
  const companies: Job[] = employers
    .filter((e) => !taken.has(e.id))
    .map((e) => ({
      key: e.id,
      title: e.name,
      sub: ["No specific vacancy", e.contactPerson, e.location].filter(Boolean).join(" · "),
      employerLeadId: e.id,
      vacancyId: "",
    }))
  const words = text.trim().toLowerCase()
  const good = suggestions.map((x) => ({
    key: x.vacancyId,
    title: x.title,
    sub: [x.employerName, ...x.reasons].join(" · "),
    employerLeadId: x.employerLeadId,
    vacancyId: x.vacancyId,
  }))
  const results = words
    ? [...jobs, ...companies].filter((x) => `${x.title} ${x.sub}`.toLowerCase().includes(words))
    : good.length
      ? good
      : jobs
  const heading = words ? "Search results" : good.length ? "Good jobs for them" : "Newest open vacancies"

  const list = (label: string, items: typeof all) =>
    items.length > 0 && (
      <section aria-label={label}>
        <h3 className="text-label font-semibold">{label}</h3>
        <ul className="divide-y divide-border">
          {items.map((x) => (
            <ShareItem
              key={x.id}
              share={x}
              title={x.vacancyTitle ? `${x.vacancyTitle} at ${x.employerName}` : x.employerName}
              href={
                x.vacancyId ? `/dashboard/vacancies?status=all&vacancy=${x.vacancyId}` : `/dashboard/employers?lead=${x.employerLeadId}`
              }
              archived={x.candidateArchived ? "candidate" : x.employerArchived ? "employer" : null}
              today={today}
              shares={shares}
              canEdit={canEdit}
              onDetails={() => onDetails(x.id)}
            />
          ))}
        </ul>
      </section>
    )

  return (
    <div className="space-y-6">
      {list(
        inProgress(stepCounts(all)) ? "Jobs in progress" : "Jobs",
        all.filter((x) => !over(x)),
      )}
      <section aria-label="Find a job" className="grid gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4">
          <h3 className="text-label font-semibold">{heading}</h3>
          {canEdit && <SharedOn date={sharedDate} today={today} onChange={setSharedDate} />}
        </div>
        {(jobs.length > 0 || companies.length > 0) && (
          <SearchBox label="Search jobs and employers" placeholder="Search any job or employer…" value={text} onChange={setText} />
        )}
        {results.length ? (
          <ul className="divide-y divide-border">
            {results.slice(0, SHOWN).map((x) => (
              <li key={x.key} className="flex items-center gap-3 py-3">
                <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-accent text-primary">
                  <BriefcaseIcon className="size-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="font-medium [overflow-wrap:anywhere]">{x.title}</p>
                  <p className="text-caption text-muted-foreground [overflow-wrap:anywhere]">{x.sub}</p>
                </div>
                {canEdit && (
                  <Button
                    aria-label={`Share the CV for ${x.title}`}
                    disabled={shares.busy.has(`${candidateId}:${x.employerLeadId}:${x.vacancyId}`)}
                    className={buttonVariants({ size: "sm", variant: "outline" })}
                    onClick={() =>
                      void shares.share({
                        candidate: { id: candidateId, name },
                        employerLeadId: x.employerLeadId,
                        vacancyId: x.vacancyId,
                        sharedDate,
                        label: x.title,
                      })
                    }
                  >
                    Share CV
                  </Button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">
            {words
              ? "No open vacancy or employer with that name."
              : "There is no open vacancy yet. Search an employer to share the CV without one."}
          </p>
        )}
        {results.length > SHOWN && (
          <p className="text-caption text-muted-foreground">
            {results.length - SHOWN} more. {words ? "Type more letters to narrow it down." : "Search to find a particular one."}
          </p>
        )}
        {words && more && (
          <p className="text-caption text-muted-foreground">
            Not every job and employer is searched here. If one is missing, open it on the Employers page and share the CV there.
          </p>
        )}
      </section>
      {list("Earlier", all.filter(over))}
      {details && (
        <ShareDetails
          share={details}
          title={details.vacancyTitle ?? details.employerName}
          shares={shares}
          onClose={() => onDetails(null)}
        />
      )}
    </div>
  )
}
