"use client"

/**
 * CV sharing + vacancies inside the lead detail sheet.
 * Candidate: suitable open vacancies, CVs shared (employer, date, interview stage, outcome),
 * and a simple "share CV" form. Employer: its vacancies and CVs received.
 * Staff simplicity first: one form, plain selects, outcome updated in place.
 */
import { useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { LoadingTimeoutNotice } from "@/components/loading-timeout"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { controlClass } from "@/components/ui/control"
import { DayInput } from "@/components/form/day-input"
import { formatDate, today } from "@/lib/dates"
import { useRecordsChanged } from "@/lib/query/records-changed"
import type { QueryClient } from "@tanstack/react-query"
import {
  SUBMISSION_OUTCOMES,
  SUBMISSION_OUTCOME_LABEL,
  SUBMISSION_STAGES,
  SUBMISSION_STAGE_LABEL,
  VACANCY_STATUS_LABEL,
  type SubmissionOutcome,
  type SubmissionStage,
  type VacancyStatus,
} from "@/lib/domain"
import { useAction } from "@/lib/use-action"
import { createSubmissionAction, getCandidateRecruitment, getEmployerRecruitment, updateSubmissionAction } from "./recruitment-actions"
import { VacancyDeleteButton, VacancyStatusButton } from "./vacancies/vacancy-forms"
import { withoutVacancy, withVacancyStatus } from "./vacancies/vacancy-live-state"

type CandidateData = Extract<Awaited<ReturnType<typeof getCandidateRecruitment>>, { ok: true }>["data"]
type EmployerData = Extract<Awaited<ReturnType<typeof getEmployerRecruitment>>, { ok: true }>["data"]
type Submission = CandidateData["submissions"][number]

const outcomeVariant = (o: string) =>
  (o === "joined" || o === "selected" ? "secondary" : o === "rejected" || o === "withdrawn" ? "destructive" : "outline") as
    | "secondary"
    | "destructive"
    | "outline"

type SubmissionChange = Pick<Submission, "id" | "interviewStage" | "outcome" | "interviewDate">
/** The panel's own copy with one CV sharing entry as just saved; the re-read behind it confirms it. */
const withSubmission = <D extends { submissions: { id: string }[] }>(data: D, now: SubmissionChange): D => ({
  ...data,
  submissions: data.submissions.map((x) => (x.id === now.id ? { ...x, ...now } : x)),
})


type LeadSummary = CandidateData["lead"]
/**
 * The open candidate dialog (stage in its header, milestone dates, stage history, edit form) reads
 * the lead-detail cache. Patch it from the share/update answer itself: invalidating it queued a
 * re-read behind the other server actions and the dialog stayed stale until a manual reload.
 */
function patchLeadDetail(client: QueryClient, candidateId: string, lead: LeadSummary) {
  if (!lead) return
  client.setQueryData(["lead-detail", candidateId], (d: unknown) => {
    if (!d || typeof d !== "object") return d
    const detail = d as { lead: Record<string, unknown>; events: unknown }
    return {
      ...detail,
      lead: {
        ...detail.lead,
        stageId: lead.stageId,
        stage: lead.stage,
        milestoneDates: lead.milestoneDates,
        dates: { ...(detail.lead.dates as Record<string, unknown>), ...lead.milestoneDates },
        nextFollowUp: lead.nextFollowUp,
        version: lead.version,
      },
      events: lead.events,
    }
  })
}

export function SubmissionRow({ x, canEdit, nameHref, onSaved }: { x: Submission & { candidateName?: string }; canEdit: boolean; nameHref?: string; onSaved: (now: SubmissionChange, panel?: CandidateData) => void }) {
  const [stage, setStage] = useState(x.interviewStage)
  const [outcome, setOutcome] = useState(x.outcome)
  const [interviewDate, setInterviewDate] = useState(x.interviewDate ?? "")
  const [pending, run] = useAction()
  const dirty = stage !== x.interviewStage || outcome !== x.outcome || interviewDate !== (x.interviewDate ?? "")
  return (
    <li className="min-w-0 rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{nameHref ? <Link href={nameHref} className="hover:underline">{x.candidateName ?? x.employerName}</Link> : (x.candidateName ?? x.employerName)}</span>
        {x.vacancyTitle && <span className="text-muted-foreground">· {x.vacancyTitle}</span>}
        <Badge variant={outcomeVariant(x.outcome)}>{SUBMISSION_OUTCOME_LABEL[x.outcome as SubmissionOutcome] ?? x.outcome}</Badge>
        {(x.candidateArchived || x.employerArchived) && <Badge variant="outline">Archived {x.candidateArchived ? "candidate" : "employer"}</Badge>}
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        CV shared {formatDate(x.sharedDate)} · {SUBMISSION_STAGE_LABEL[x.interviewStage as SubmissionStage] ?? x.interviewStage}
        {x.interviewDate ? ` · Interview ${formatDate(x.interviewDate)}` : ""}
        {x.notes ? ` · ${x.notes}` : ""}
      </p>
      {canEdit && !x.candidateArchived && !x.employerArchived && (
        <div className="mt-2 grid min-w-0 gap-2 min-[560px]:grid-cols-2">
          <label className="grid min-w-0 gap-1 text-xs text-muted-foreground">
            Interview stage
            <select aria-label="Interview stage" className={controlClass} value={stage} onChange={(e) => setStage(e.target.value)}>
              {SUBMISSION_STAGES.map((v) => (
                <option key={v} value={v}>
                  {SUBMISSION_STAGE_LABEL[v]}
                </option>
              ))}
            </select>
          </label>
          <label className="grid min-w-0 gap-1 text-xs text-muted-foreground">
            Outcome
            <select aria-label="Outcome" className={controlClass} value={outcome} onChange={(e) => setOutcome(e.target.value)}>
              {SUBMISSION_OUTCOMES.map((v) => (
                <option key={v} value={v}>
                  {SUBMISSION_OUTCOME_LABEL[v]}
                </option>
              ))}
            </select>
          </label>
          <label className="grid min-w-0 gap-1 text-xs text-muted-foreground">
            Interview date
            {/* DayInput, not type="date": the browser's own box follows the computer's language (12/22/2026). */}
            <DayInput aria-label="Interview date" value={interviewDate} onChange={setInterviewDate} />
          </label>
          <Button
            type="button"
            size="sm"
            className="self-end justify-self-start min-[560px]:justify-self-end"
            disabled={!dirty || pending}
            aria-busy={pending}
            onClick={() =>
              run(async () => {
                const r = await updateSubmissionAction({ id: x.id, interviewStage: stage, outcome, interviewDate, notes: x.notes ?? "" })
                if (!r.ok) return void toast.error(r.error)
                toast.success("CV submission updated.")
                onSaved({ id: x.id, interviewStage: stage, outcome, interviewDate: interviewDate || null }, r.data.panel)
              })
            }
          >
            {pending ? "Saving…" : "Save"}
          </Button>
        </div>
      )}
    </li>
  )
}

export function CandidateRecruitmentPanel({ candidateId, canEdit }: { candidateId: string; canEdit: boolean }) {
  const queryClient = useQueryClient()
  const [pending, run] = useAction()
  const [vacancyId, setVacancyId] = useState("")
  const [employerId, setEmployerId] = useState("")
  const [sharedDate, setSharedDate] = useState(() => today())
  const shareFormRef = useRef<HTMLFormElement>(null)
  // One key per share attempt: a lost answer is retried once with the same key, so the server
  // finds the share it already recorded instead of duplicating or refusing it.
  const shareKeyRef = useRef("")
  const query = useQuery({
    queryKey: ["candidate-recruitment", candidateId],
    queryFn: async (): Promise<CandidateData | null> => {
      const r = await getCandidateRecruitment(candidateId)
      return r.ok ? r.data : null
    },
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  })
  // Panel data, the employer's own copy of it and the page's KPI headers all move on a CV-sharing change.
  const router = useRouter()
  // Only the employer's copy and the bell are re-read; this panel and the lead dialog are patched
  // from the action's own answer. The page behind (row stage, KPIs) is redrawn once.
  const recordsChanged = useRecordsChanged(["employer-recruitment", "notifications"])
  const refresh = () => {
    recordsChanged()
    router.refresh()
  }
  if (query.isPending)
    return (
      <div className="space-y-2">
        <p className="text-muted-foreground">Loading CV sharing…</p>
        <LoadingTimeoutNotice onRetry={() => void query.refetch({ cancelRefetch: true })} />
      </div>
    )
  const data = query.data
  // It used to vanish without a word when it could not be read.
  if (!data)
    return (
      <div className="space-y-2">
        <p className="text-muted-foreground">CV sharing could not be loaded here.</p>
        <Button size="sm" variant="outline" onClick={() => void query.refetch()}>
          Try again
        </Button>
      </div>
    )
  return (
    <div className="space-y-5">
      <section aria-label="Suitable vacancies" className="space-y-2">
        <h3 className="text-label font-semibold">Suitable open vacancies</h3>
        {data.suggestions.length ? (
          <ul className="space-y-2">
            {data.suggestions.map((x) => (
              <li key={x.vacancyId} className="rounded-lg border border-border p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{x.title}</span>
                  <span className="text-muted-foreground">at {x.employerName}</span>
                  <Badge variant="secondary">{x.score}% match</Badge>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {[x.location, `${x.positions} position${x.positions === 1 ? "" : "s"}`, x.reasons.join(" · ")]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                {canEdit && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="mt-2"
                    onClick={() => {
                      setVacancyId(x.vacancyId)
                      setEmployerId(x.employerLeadId)
                      // The form sits below the submissions list, off-screen on a phone: bring it into view.
                      requestAnimationFrame(() => shareFormRef.current?.scrollIntoView({ block: "center", behavior: "smooth" }))
                    }}
                  >
                    Share CV for this vacancy
                  </Button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">
            No open vacancy matches this candidate&apos;s role, skills or location yet. Add vacancies on the{" "}
            <Link className="underline" href="/dashboard/vacancies">
              Vacancies page
            </Link>
            .
          </p>
        )}
      </section>

      <section aria-label="CV sharing and interviews" className="space-y-2">
        <h3 className="text-label font-semibold">CV sharing &amp; interviews</h3>
        {data.submissions.length ? (
          <ul className="space-y-2">
            {data.submissions.map((x) => (
              <SubmissionRow
                key={`${x.id}-${x.updatedAt}`}
                x={x}
                canEdit={canEdit}
                onSaved={(now, panel) => {
                  if (panel) {
                    queryClient.setQueryData<CandidateData | null>(["candidate-recruitment", candidateId], panel)
                    patchLeadDetail(queryClient, candidateId, panel.lead)
                  } else
                    queryClient.setQueryData<CandidateData | null>(["candidate-recruitment", candidateId], (d) => (d ? withSubmission(d, now) : d))
                  refresh()
                }}
              />
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">This CV has not been shared with any employer yet.</p>
        )}
        {canEdit && (
          <form
            ref={shareFormRef}
            className="grid gap-2 rounded-lg border border-border p-3"
            onSubmit={(e) => {
              e.preventDefault()
              run(async () => {
                shareKeyRef.current ||= crypto.randomUUID()
                const payload = {
                  candidateLeadId: candidateId,
                  vacancyId,
                  employerLeadId: employerId,
                  sharedDate,
                  interviewStage: "cv_shared",
                  outcome: "pending",
                  interviewDate: "",
                  notes: "",
                  submissionKey: shareKeyRef.current,
                }
                let r = await createSubmissionAction(payload).catch(() => null)
                if (!r || (!r.ok && /could not be reached|did not answer|took too long/i.test(r.error))) {
                  await new Promise((resolve) => setTimeout(resolve, 800))
                  r = await createSubmissionAction(payload)
                }
                if (!r.ok) return void toast.error(r.error)
                shareKeyRef.current = ""
                queryClient.setQueryData<CandidateData | null>(["candidate-recruitment", candidateId], r.data.panel)
                patchLeadDetail(queryClient, candidateId, r.data.panel.lead)
                toast.success("CV sharing recorded.")
                setVacancyId("")
                setEmployerId("")
                refresh()
              })
            }}
          >
            <p className="font-medium">Share CV</p>
            <label className="grid gap-1 text-xs text-muted-foreground">
              Vacancy (optional)
              <select
                aria-label="Vacancy"
                className={controlClass}
                value={vacancyId}
                onChange={(e) => {
                  setVacancyId(e.target.value)
                  // A vacancy belongs to one employer: fill it in, never silently clear it.
                  const v = data.openVacancies.find((x) => x.id === e.target.value)
                  if (v) setEmployerId(v.employerLeadId)
                }}
              >
                <option value="">No specific vacancy</option>
                {data.openVacancies.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.title} — {v.employerName}
                    {v.location ? ` (${v.location})` : ""}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-xs text-muted-foreground">
              Employer{vacancyId ? " (from the vacancy)" : ""}
              <select
                aria-label="Employer"
                className={controlClass}
                value={employerId}
                onChange={(e) => setEmployerId(e.target.value)}
                disabled={Boolean(vacancyId)}
                required={!vacancyId}
              >
                  <option value="">Choose employer</option>
                  {data.employers.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                      {[v.contactPerson, v.location].filter(Boolean).length
                        ? ` (${[v.contactPerson, v.location].filter(Boolean).join(" · ")})`
                        : ""}
                    </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-xs text-muted-foreground">
              Date shared
              <DayInput aria-label="Date shared" value={sharedDate} onChange={setSharedDate} required />
            </label>
            {!vacancyId && !employerId && <p className="text-xs text-muted-foreground">Choose a vacancy or an employer to record this CV share.</p>}
            <Button type="submit" size="sm" disabled={pending || (!vacancyId && !employerId)} aria-busy={pending}>
              {pending ? "Recording…" : "Record CV shared"}
            </Button>
          </form>
        )}
      </section>
    </div>
  )
}

export function EmployerRecruitmentPanel({
  employerId,
  canEdit,
  canDelete = false,
}: {
  employerId: string
  canEdit: boolean
  /** Administrators: a closed vacancy can be deleted. */
  canDelete?: boolean
}) {
  const queryClient = useQueryClient()
  const query = useQuery({
    queryKey: ["employer-recruitment", employerId],
    queryFn: async (): Promise<EmployerData | null> => {
      const r = await getEmployerRecruitment(employerId)
      return r.ok ? r.data : null
    },
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  })
  const router = useRouter()
  // The candidate's dialog/panel are not open here: drop their cached copies (inactive) and the
  // bell, and redraw the page behind once, instead of re-reading every record query.
  const recordsChanged = useRecordsChanged(["lead-detail", "candidate-recruitment", "notifications"])
  const refresh = () => {
    recordsChanged()
    router.refresh()
  }
  // Closed / reopened: the badge and button in this dialog change now, the reload behind them confirms it.
  const statusChanged = (id: string, status: "open" | "closed") => {
    queryClient.setQueryData<EmployerData | null>(["employer-recruitment", employerId], (d) => (d ? withVacancyStatus(d, id, status, today()) : d))
    refresh()
  }
  // The link to this employer's vacancies stays available while the summary loads or if it cannot be loaded.
  const vacanciesLink = (
    <Button
      nativeButton={false}
      size="sm"
      variant="outline"
      render={<Link href={`/dashboard/vacancies?employer=${encodeURIComponent(employerId)}`} />}
    >
      {canEdit ? "Add / edit vacancies" : "Open vacancies"}
    </Button>
  )
  if (query.isPending || !query.data)
    return (
      <section aria-label="Vacancies" className="space-y-2">
        <h3 className="text-label font-semibold">Vacancies</h3>
        <p className="text-muted-foreground" role="status">
          {query.isPending ? "Loading vacancies…" : "This employer's vacancies could not be loaded here."}
        </p>
        {query.isPending ? (
          <LoadingTimeoutNotice onRetry={() => void query.refetch({ cancelRefetch: true })} />
        ) : (
          <Button size="sm" variant="outline" onClick={() => void query.refetch()}>
            Try again
          </Button>
        )}
        {vacanciesLink}
      </section>
    )
  const data = query.data
  return (
    <div className="space-y-5">
      <section aria-label="Vacancies" className="space-y-2">
        <h3 className="text-label font-semibold">Vacancies</h3>
        {data.vacancies.length ? (
          <ul className="space-y-2">
            {data.vacancies.map((v) => (
              <li key={v.id} className="rounded-lg border border-border p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{v.title}</span>
                  <Badge variant={v.status === "open" ? "secondary" : "outline"}>
                    {VACANCY_STATUS_LABEL[v.status as VacancyStatus] ?? v.status}
                  </Badge>
                  <span className="text-xs text-muted-foreground">
                    {v.positions} position{v.positions === 1 ? "" : "s"}
                    {v.location ? ` · ${v.location}` : ""} · opened {formatDate(v.openedDate)}
                    {v.closedDate ? ` · closed ${formatDate(v.closedDate)}` : ""}
                  </span>
                </div>
                {v.requirements && <p className="mt-1 text-xs text-muted-foreground">{v.requirements}</p>}
                {canEdit && (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <VacancyStatusButton id={v.id} status={v.status} title={v.title} onDone={(status) => statusChanged(v.id, status)} />
                    {canDelete && (
                      <VacancyDeleteButton
                        id={v.id}
                        status={v.status}
                        title={v.title}
                        sharedCvs={data.submissions.filter((x) => x.vacancyId === v.id).length}
                        onDone={() => {
                          queryClient.setQueryData<EmployerData | null>(["employer-recruitment", employerId], (d) => (d ? withoutVacancy(d, v.id) : d))
                          refresh()
                        }}
                      />
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">No vacancies recorded for this employer yet.</p>
        )}
        {vacanciesLink}
      </section>
      <section aria-label="CVs received" className="space-y-2">
        <h3 className="text-label font-semibold">CVs received</h3>
        {data.submissions.length ? (
          <ul className="space-y-2">
            {data.submissions.map((x) => (
              <SubmissionRow
                key={`${x.id}-${x.updatedAt}`}
                x={{ ...x, employerName: "" }}
                canEdit={canEdit}
                onSaved={(now) => {
                  queryClient.setQueryData<EmployerData | null>(["employer-recruitment", employerId], (d) => (d ? withSubmission(d, now) : d))
                  refresh()
                }}
              />
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">No CVs have been shared with this employer yet.</p>
        )}
      </section>
    </div>
  )
}
