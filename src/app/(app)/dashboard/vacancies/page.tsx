import { Suspense } from "react"
import type { Metadata } from "next"
import Link from "next/link"
import { PageContainer } from "@/components/page-header"
import { PageHero } from "@/components/page-hero"
import { PageSkeleton } from "@/components/page-skeleton"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { requireCurrentOrgId } from "@/db/rls"
import { formatDate } from "@/lib/dates"
import {
  SUBMISSION_OUTCOME_LABEL,
  SUBMISSION_STAGE_LABEL,
  VACANCY_STATUS_LABEL,
  type SubmissionOutcome,
  type SubmissionStage,
} from "@/lib/domain"
import { organisationPageData } from "@/lib/organisation-context"
import { can } from "@/lib/permissions"
import { first, type SearchParams } from "@/lib/period"
import { vacanciesPageData } from "@/lib/recruitment/service"
import { requireModulePage, requirePage } from "@/lib/session"
import { VacancySearchInput, VacancySearchScope } from "./vacancy-search"
import { SetupPendingCard } from "@/components/setup-pending-card"
import { VacancyDeleteButton, VacancyForm, VacancyStatusButton } from "./vacancy-forms"
import {
  VacancyCardHeader,
  VacancyCounts,
  VacancyGate,
  VacancyListTop,
  VacancyLive,
  VacancyLiveSearchItem,
  VacancyRequirements,
} from "./vacancy-live"
import type { VacancySummary } from "./vacancy-live-state"
import { emptyVacancy } from "./vacancy-form-values"

export const metadata: Metadata = { title: "Vacancies" }

export default function Page({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return (
    <Suspense fallback={<PageSkeleton cards={4} charts={0} />}>
      <Content searchParams={searchParams} />
    </Suspense>
  )
}

async function Content({ searchParams }: { searchParams: Promise<SearchParams> }) {
  // Sequential gates, like candidates/new: parallel gates fan out against the
  // one-socket pool and crashed this page on direct load under burst.
  const user = await requirePage("reports:view")
  await requireModulePage("recruitment")
  const sp = await searchParams
  const presetEmployer = first(sp.employer) ?? ""
  // Opened from an employer record ("Add / edit vacancies"): that employer's vacancies, open and closed, are listed so
  // they can be edited or closed there, not a blank list of every employer's open vacancies.
  const rawStatus = first(sp.status)
  const status = rawStatus === "closed" ? "closed" : rawStatus === "all" || (!rawStatus && presetEmployer) ? "all" : "open"
  const q = (first(sp.q) ?? "").trim().toLowerCase()
  const data = await organisationPageData("vacancies", user, [], (tx) =>
    vacanciesPageData(tx, requireCurrentOrgId()),
  )
  const canEdit = can(user.role, "imports:manage")
  const canDelete = can(user.role, "records:archive")
  // An employer in the URL always scopes the page to that employer — even one with no vacancies yet, an
  // archived employer, or a stale/unknown id. Falling back to every employer's vacancies (the old behaviour
  // for unknown ids) made other companies' requirements look like the selected employer's.
  const employerFilter = presetEmployer
  const employerFilterName =
    data.employers.find((e) => e.id === presetEmployer)?.name ??
    data.vacancies.find((v) => v.employerLeadId === presetEmployer)?.employerName
  const scoped = employerFilter ? data.vacancies.filter((v) => v.employerLeadId === employerFilter) : data.vacancies
  const shown = scoped.filter(
    (v) =>
      (status === "all" || v.status === status) &&
      (!q || [v.title, v.employerName, v.location, v.requirements].some((x) => x?.toLowerCase().includes(q))),
  )
  const statusHref = (x: string) =>
    `/dashboard/vacancies?status=${x}${q ? `&q=${encodeURIComponent(q)}` : ""}${employerFilter ? `&employer=${encodeURIComponent(employerFilter)}` : ""}`
  const summary = (v: (typeof scoped)[number]): VacancySummary => ({
    id: v.id,
    employerLeadId: v.employerLeadId,
    employerName: v.employerName,
    title: v.title,
    positions: v.positions,
    location: v.location ?? "",
    status: v.status,
    requirements: v.requirements ?? "",
    openedDate: v.openedDate,
    closedDate: v.closedDate ?? "",
  })
  const summaries = scoped.map(summary)
  // Header counts follow the same scope as the list; global counts above one employer's list read as theirs.
  // While scoped to a known employer, the Add form only offers that employer, so a vacancy added here can
  // never land invisibly under a different employer. Edit forms keep the full list (moving a vacancy stays possible).
  const addEmployers = employerFilter ? data.employers.filter((e) => e.id === employerFilter) : data.employers

  return (
    <VacancySearchScope>
      <VacancyLive vacancies={summaries}>
        <PageContainer>
          <PageHero
            title="Vacancies"
            subtitle="Employer requirements, the CVs shared for each one, and candidates who suit them."
            chips={<VacancyCounts />}
          />
          <div className="flex flex-wrap items-center gap-2">
            {(["open", "closed", "all"] as const).map((x) => (
              <Button
                key={x}
                nativeButton={false}
                size="sm"
                variant={status === x ? "default" : "outline"}
                render={<Link href={statusHref(x)} />}
              >
                {x === "all" ? "All" : VACANCY_STATUS_LABEL[x]}
              </Button>
            ))}
            {employerFilter && (
              <Badge variant="outline" className="h-8 gap-2">
                Employer: {employerFilterName ?? "selected"}
                <Link className="underline" href={`/dashboard/vacancies?status=${status}${q ? `&q=${encodeURIComponent(q)}` : ""}`}>
                  Show all employers
                </Link>
              </Badge>
            )}
            <form method="get" className="flex w-full flex-wrap gap-2 sm:ms-auto sm:w-auto">
              <input type="hidden" name="status" value={status} />
              {/* Employer filter, on the page itself (it used to be reachable only from an employer record).
              A scoped employer that is not in the active list (archived/unknown) stays as its own option so
              submitting the search never silently widens the scope to all employers. */}
              <select
                name="employer"
                aria-label="Filter by employer"
                defaultValue={employerFilter}
                className="h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm sm:w-56 sm:flex-none"
              >
                <option value="">All employers</option>
                {employerFilter && !data.employers.some((e) => e.id === employerFilter) && (
                  <option value={employerFilter}>{employerFilterName ?? "Selected employer"}</option>
                )}
                {data.employers.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </select>
              <VacancySearchInput
                defaultValue={first(sp.q) ?? ""}
                placeholder="Search title, employer, location…"
                aria-label="Search vacancies"
                className="h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm sm:w-64 sm:flex-none"
              />
              <Button type="submit" size="sm" variant="outline">
                Filter
              </Button>
            </form>
          </div>

          {data.schemaMissing && (
            <SetupPendingCard
              variant={data.schemaStatus === "no_access" ? "no_access" : "missing"}
              what={
                data.schemaStatus === "no_access"
                  ? "Vacancies cannot be added or shown yet, because the vacancies tables exist but this app's database role cannot read them."
                  : "Vacancies cannot be added or shown yet, because the vacancies tables are not in the database."
              }
            />
          )}

          {canEdit && !data.schemaMissing && (
            // Target of the navbar "+ New › Vacancy" shortcut (/dashboard/vacancies#add-vacancy).
            <Card id="add-vacancy" className="scroll-mt-24">
              <CardHeader>
                <CardTitle>Add vacancy</CardTitle>
                <CardDescription>
                  One record per requirement. The employer&apos;s summary on its lead record stays as it is.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {addEmployers.length ? (
                  <VacancyForm
                    employers={addEmployers}
                    initial={emptyVacancy(addEmployers.some((e) => e.id === presetEmployer) ? presetEmployer : "")}
                    submitLabel="Add vacancy"
                  />
                ) : employerFilter ? (
                  <p className="text-body-sm text-muted-foreground">
                    This employer is archived or no longer exists, so vacancies cannot be added for it here. Show all employers to add one.
                  </p>
                ) : (
                  <p className="text-body-sm text-muted-foreground">Add an employer lead first, then record its vacancies here.</p>
                )}
              </CardContent>
            </Card>
          )}

          <VacancyListTop
            filter={status}
            employerId={employerFilter}
            shownIds={shown.map((v) => v.id)}
            empty={
              data.schemaMissing
                ? "No vacancies to show until the database update is applied."
                : employerFilter && !scoped.length
                  ? employerFilterName
                    ? `No vacancies recorded for ${employerFilterName} yet.${canEdit && addEmployers.length ? " Add the first one above." : ""}`
                    : "No vacancies for the selected employer. It may be archived or no longer exist — show all employers to see every vacancy."
                  : scoped.length
                    ? "No vacancies match this filter."
                    : "No vacancies yet. Add the first employer requirement above."
            }
          />
          {shown.map((v) => (
            <VacancyGate key={v.id} id={v.id} filter={status} employerId={employerFilter}>
              <VacancyLiveSearchItem vacancy={summary(v)}>
                <Card>
                  <VacancyCardHeader vacancy={summary(v)}>
                    {v.employerArchived && <Badge variant="outline">Employer archived</Badge>}
                  </VacancyCardHeader>
                  <CardContent className="space-y-4">
                    <VacancyRequirements vacancy={summary(v)} />
                    <div className="grid gap-4 lg:grid-cols-2">
                      <section aria-label={`CVs shared for ${v.title}`} className="space-y-2">
                        <h3 className="text-label font-semibold">CVs shared ({v.submissions.length})</h3>
                        {v.submissions.length ? (
                          <ul className="space-y-1.5 text-body-sm">
                            {v.submissions.map((x) => (
                              <li key={x.id} className="flex flex-wrap items-center gap-2">
                                <Link
                                  className="font-medium hover:underline"
                                  href={`/dashboard/candidates?scope=all&lead=${x.candidateLeadId}`}
                                >
                                  {x.candidateName}
                                </Link>
                                <span className="text-muted-foreground">
                                  {formatDate(x.sharedDate)} ·{" "}
                                  {SUBMISSION_STAGE_LABEL[x.interviewStage as SubmissionStage] ?? x.interviewStage}
                                </span>
                                <Badge variant="outline">{SUBMISSION_OUTCOME_LABEL[x.outcome as SubmissionOutcome] ?? x.outcome}</Badge>
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p className="text-body-sm text-muted-foreground">
                            No CVs shared for this vacancy yet. Open a candidate and use “Share CV”.
                          </p>
                        )}
                      </section>
                      <section aria-label={`Suitable candidates for ${v.title}`} className="space-y-2">
                        <h3 className="text-label font-semibold">Suitable candidates</h3>
                        {v.status !== "open" ? (
                          <p className="text-body-sm text-muted-foreground">Closed vacancy — suggestions are only for open vacancies.</p>
                        ) : v.suggestions.length ? (
                          <ul className="space-y-1.5 text-body-sm">
                            {v.suggestions.map((x) => (
                              <li key={x.candidateId}>
                                <Link
                                  className="font-medium hover:underline"
                                  href={`/dashboard/candidates?scope=all&lead=${x.candidateId}`}
                                >
                                  {x.name}
                                </Link>{" "}
                                <Badge variant="secondary">{x.score}% match</Badge>
                                <span className="block text-xs text-muted-foreground">
                                  {[x.jobRole, x.location, x.reasons.join(" · ")].filter(Boolean).join(" · ")}
                                </span>
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p className="text-body-sm text-muted-foreground">
                            No candidate matches the title, requirements or location yet.
                          </p>
                        )}
                      </section>
                    </div>
                    {canEdit && v.employerArchived && (
                      <p className="text-body-sm text-muted-foreground">
                        This employer is archived, so its vacancies stay closed. Restore the employer from Archived records to reopen them.
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-2 empty:hidden">
                      {canEdit && !v.employerArchived && <VacancyStatusButton id={v.id} status={v.status} title={v.title} />}
                      {canDelete && (
                        <VacancyDeleteButton id={v.id} status={v.status} title={v.title} sharedCvs={v.submissions.length} />
                      )}
                    </div>
                    {canEdit && !v.employerArchived && (
                      <details>
                        <summary className="cursor-pointer text-body-sm font-medium">Edit vacancy</summary>
                        <div className="pt-3">
                          <VacancyForm
                            key={`${v.id}-${v.updatedAt}`}
                            employers={data.employers}
                            currentEmployerName={v.employerName}
                            initial={{
                              id: v.id,
                              employerLeadId: v.employerLeadId,
                              title: v.title,
                              positions: v.positions,
                              location: v.location ?? "",
                              status: v.status,
                              requirements: v.requirements ?? "",
                              openedDate: v.openedDate,
                              closedDate: v.closedDate ?? "",
                            }}
                            submitLabel="Save vacancy"
                          />
                        </div>
                      </details>
                    )}
                  </CardContent>
                </Card>
              </VacancyLiveSearchItem>
            </VacancyGate>
          ))}
        </PageContainer>
      </VacancyLive>
    </VacancySearchScope>
  )
}
