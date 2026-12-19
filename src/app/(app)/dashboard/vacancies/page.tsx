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
  type VacancyStatus,
} from "@/lib/domain"
import { formatInt } from "@/lib/format"
import { withActiveOrganisationContextForRender } from "@/lib/organisation-context"
import { can } from "@/lib/permissions"
import { first, type SearchParams } from "@/lib/period"
import { vacanciesPageData } from "@/lib/recruitment/service"
import { requireModulePage, requirePage } from "@/lib/session"
import { LiveSearchInput } from "@/components/business-development/live-search-input"
import { SetupPendingCard } from "@/components/setup-pending-card"
import { VacancyForm, VacancyStatusButton } from "./vacancy-forms"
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
  const [user] = await Promise.all([requirePage("reports:view"), requireModulePage("recruitment")])
  const sp = await searchParams
  const presetEmployer = first(sp.employer) ?? ""
  // Opened from an employer record ("Add / edit vacancies"): that employer's vacancies, open and closed, are listed so
  // they can be edited or closed there, not a blank list of every employer's open vacancies.
  const rawStatus = first(sp.status)
  const status = rawStatus === "closed" ? "closed" : rawStatus === "all" || (!rawStatus && presetEmployer) ? "all" : "open"
  const q = (first(sp.q) ?? "").trim().toLowerCase()
  const data = await withActiveOrganisationContextForRender(user.id, user.activeOrganisationId, (tx) =>
    vacanciesPageData(tx, requireCurrentOrgId()),
  )
  const canEdit = can(user.role, "imports:manage")
  // A known employer filters the list even when it has no vacancies yet (it used to fall back to every employer's
  // vacancies, so "Add / edit vacancies" from a new employer showed other companies' requirements).
  const employerFilter =
    presetEmployer &&
    (data.employers.some((e) => e.id === presetEmployer) || data.vacancies.some((v) => v.employerLeadId === presetEmployer))
      ? presetEmployer
      : ""
  const employerFilterName =
    data.employers.find((e) => e.id === presetEmployer)?.name ??
    data.vacancies.find((v) => v.employerLeadId === presetEmployer)?.employerName
  const shown = data.vacancies.filter(
    (v) =>
      (status === "all" || v.status === status) &&
      (!employerFilter || v.employerLeadId === employerFilter) &&
      (!q || [v.title, v.employerName, v.location, v.requirements].some((x) => x?.toLowerCase().includes(q))),
  )
  const statusHref = (x: string) =>
    `/dashboard/vacancies?status=${x}${q ? `&q=${encodeURIComponent(q)}` : ""}${employerFilter ? `&employer=${employerFilter}` : ""}`
  const openCount = data.vacancies.filter((v) => v.status === "open").length
  const openPositions = data.vacancies.filter((v) => v.status === "open").reduce((n, v) => n + v.positions, 0)

  return (
    <PageContainer>
      <PageHero
        title="Vacancies"
        subtitle="Employer requirements, the CVs shared for each one, and candidates who suit them."
        chips={
          <Badge variant="secondary">
            {formatInt(openCount)} open · {formatInt(openPositions)} positions
          </Badge>
        }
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
        <form method="get" className="flex w-full gap-2 sm:ms-auto sm:w-auto">
          <input type="hidden" name="status" value={status} />
          {employerFilter && <input type="hidden" name="employer" value={employerFilter} />}
          <LiveSearchInput
            defaultValue={first(sp.q) ?? ""}
            placeholder="Search title, employer, location…"
            aria-label="Search vacancies"
            className="h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm sm:w-64 sm:flex-none"
          />
          <Button type="submit" size="sm" variant="outline">
            Search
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
            <CardDescription>One record per requirement. The employer&apos;s summary on its lead record stays as it is.</CardDescription>
          </CardHeader>
          <CardContent>
            {data.employers.length ? (
              <VacancyForm
                employers={data.employers}
                initial={emptyVacancy(data.employers.some((e) => e.id === presetEmployer) ? presetEmployer : "")}
                submitLabel="Add vacancy"
              />
            ) : (
              <p className="text-body-sm text-muted-foreground">Add an employer lead first, then record its vacancies here.</p>
            )}
          </CardContent>
        </Card>
      )}

      {!shown.length ? (
        <Card>
          <CardContent className="py-10 text-center text-muted-foreground">
            {data.schemaMissing
              ? "No vacancies to show until the database update is applied."
              : employerFilter && !data.vacancies.some((v) => v.employerLeadId === employerFilter)
                ? `No vacancies recorded for ${employerFilterName ?? "this employer"} yet.${canEdit ? " Add the first one above." : ""}`
                : data.vacancies.length
                  ? "No vacancies match this filter."
                  : "No vacancies yet. Add the first employer requirement above."}
          </CardContent>
        </Card>
      ) : (
        shown.map((v) => (
          <Card key={v.id}>
            <CardHeader>
              <CardTitle className="flex flex-wrap items-center gap-2">
                {v.title}
                <Badge variant={v.status === "open" ? "secondary" : "outline"}>
                  {VACANCY_STATUS_LABEL[v.status as VacancyStatus] ?? v.status}
                </Badge>
                {v.employerArchived && <Badge variant="outline">Employer archived</Badge>}
              </CardTitle>
              <CardDescription>
                {v.employerName} · {v.positions} position{v.positions === 1 ? "" : "s"}
                {v.location ? ` · ${v.location}` : ""} · opened {formatDate(v.openedDate)}
                {v.closedDate ? ` · closed ${formatDate(v.closedDate)}` : ""}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {v.requirements && <p className="text-body-sm whitespace-pre-wrap">{v.requirements}</p>}
              <div className="grid gap-4 lg:grid-cols-2">
                <section aria-label={`CVs shared for ${v.title}`} className="space-y-2">
                  <h3 className="text-label font-semibold">CVs shared ({v.submissions.length})</h3>
                  {v.submissions.length ? (
                    <ul className="space-y-1.5 text-body-sm">
                      {v.submissions.map((x) => (
                        <li key={x.id} className="flex flex-wrap items-center gap-2">
                          <Link className="font-medium hover:underline" href={`/dashboard/candidates?scope=all&lead=${x.candidateLeadId}`}>
                            {x.candidateName}
                          </Link>
                          <span className="text-muted-foreground">
                            {formatDate(x.sharedDate)} · {SUBMISSION_STAGE_LABEL[x.interviewStage as SubmissionStage] ?? x.interviewStage}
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
                          <Link className="font-medium hover:underline" href={`/dashboard/candidates?scope=all&lead=${x.candidateId}`}>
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
                    <p className="text-body-sm text-muted-foreground">No candidate matches the title, requirements or location yet.</p>
                  )}
                </section>
              </div>
              {canEdit && v.employerArchived && (
                <p className="text-body-sm text-muted-foreground">
                  This employer is archived, so its vacancies stay closed. Restore the employer from Archived records to reopen them.
                </p>
              )}
              {canEdit && !v.employerArchived && (
                <div className="flex flex-wrap items-center gap-2">
                  <VacancyStatusButton id={v.id} status={v.status} title={v.title} />
                </div>
              )}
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
        ))
      )}
    </PageContainer>
  )
}
