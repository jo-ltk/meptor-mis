import { Suspense } from "react"
import type { Metadata } from "next"
import { PageContainer } from "@/components/page-header"
import { PageHero } from "@/components/page-hero"
import { PageSkeleton } from "@/components/page-skeleton"
import { SetupPendingCard } from "@/components/setup-pending-card"
import { requireCurrentOrgId } from "@/db/rls"
import { today } from "@/lib/dates"
import { organisationPageData } from "@/lib/organisation-context"
import { can } from "@/lib/permissions"
import { first, type SearchParams } from "@/lib/period"
import { vacanciesPageData } from "@/lib/recruitment/service"
import { stepCounts, VACANCY_PAGE, VACANCY_VIEWS, type VacancyView } from "@/lib/recruitment/vacancy-view"
import { requireModulePage, requirePage } from "@/lib/session"
import { AddVacancyButton, VacancyList } from "./vacancy-list"
import { VacancyCounts, VacancyLive } from "./vacancy-live"
import type { VacancySummary } from "./vacancy-live-state"
import type { VacancyRow } from "./vacancy-parts"

export const metadata: Metadata = { title: "Vacancies" }

export default function Page({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return (
    <Suspense fallback={<PageSkeleton variant="table" />}>
      <Content searchParams={searchParams} />
    </Suspense>
  )
}

async function Content({ searchParams }: { searchParams: Promise<SearchParams> }) {
  // Sequential gates, like candidates/new: parallel gates fan out against the
  // one-socket pool and crashed this page on direct load under burst.
  const user = await requirePage("leads:view")
  await requireModulePage("recruitment")
  const sp = await searchParams
  // An employer in the URL always scopes the page to that employer — even one with no vacancies yet, an
  // archived employer, or a stale/unknown id. Falling back to every employer's vacancies (the old behaviour
  // for unknown ids) made other companies' requirements look like the selected employer's.
  const employerId = first(sp.employer) ?? ""
  // Opened from an employer record ("Add / edit vacancies"): that employer's vacancies, open and closed, are listed so
  // they can be edited or closed there, not a blank list of every employer's open vacancies.
  const rawStatus = first(sp.status)
  const view = VACANCY_VIEWS.find((x) => x === rawStatus) ?? ((!rawStatus && employerId ? "all" : "open") satisfies VacancyView)
  const search = (first(sp.q) ?? "").trim()
  const focus = first(sp.add) ? "add" : first(sp.vacancy)
  const show = Math.max(VACANCY_PAGE, Math.trunc(Number(first(sp.show))) || 0)
  const data = await organisationPageData("vacancies", user, [view, search, employerId, focus ?? "", String(show)], (tx) =>
    vacanciesPageData(tx, requireCurrentOrgId(), { view, search, employerId, focus, show }),
  )
  const canEdit = can(user.role, "leads:edit")
  const canDelete = can(user.role, "records:archive")
  const employerName = employerId ? (data.employers[0]?.name ?? data.vacancies[0]?.employerName) : undefined
  type Vacancy = (typeof data.vacancies)[number]
  const summary = (v: Vacancy): VacancySummary => ({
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
  const row = (v: Vacancy): VacancyRow => ({
    ...summary(v),
    employerArchived: v.employerArchived,
    candidates: v.submissions.map((x) => ({
      id: x.id,
      candidateLeadId: x.candidateLeadId,
      candidateName: x.candidateName,
      sharedDate: x.sharedDate,
      interviewStage: x.interviewStage,
      interviewDate: x.interviewDate,
      outcome: x.outcome,
      notes: x.notes,
      updatedAt: x.updatedAt,
    })),
  })
  const focused = data.vacancies.find((v) => v.id === focus)
  const rows = data.pageIds.flatMap((id) => data.vacancies.find((v) => v.id === id) ?? [])

  // Header counts follow the same scope as the list; global counts above one employer's list read as theirs.
  return (
    <VacancyLive vacancies={data.vacancies.map(summary)} rest={data.rest}>
      <PageContainer>
        <PageHero
          phoneBar
          title="Vacancies"
          subtitle="Jobs your employers want to fill, and what to do next for each one."
          chips={<VacancyCounts />}
          tools={canEdit && !data.schemaMissing && <AddVacancyButton />}
        />
        {data.schemaMissing ? (
          <SetupPendingCard
            variant={data.schemaStatus === "no_access" ? "no_access" : "missing"}
            what={
              data.schemaStatus === "no_access"
                ? "Vacancies cannot be added or shown yet, because the vacancies tables exist but this app's database role cannot read them."
                : "Vacancies cannot be added or shown yet, because the vacancies tables are not in the database."
            }
          />
        ) : (
          <VacancyList
            rows={rows.map(row)}
            total={data.total}
            focus={focus}
            focusRow={focused ? row(focused) : null}
            figures={Object.fromEntries(data.vacancies.filter((v) => v.submissions.length).map((v) => [v.id, stepCounts(v.submissions)]))}
            view={view}
            search={search}
            employerId={employerId}
            employerName={employerName}
            employers={data.employers}
            moreEmployers={data.more}
            emptyText={
              data.any
                ? null
                : employerId
                  ? employerName
                    ? `Nothing is recorded for ${employerName} yet.`
                    : "This employer may be archived or no longer exist."
                  : canEdit
                    ? "Write down a job an employer wants to fill. Then share CVs for it and follow each candidate until they join."
                    : "Vacancies appear here as soon as a manager adds them."
            }
            noEmployer={
              employerId
                ? "This employer is archived or no longer exists, so vacancies cannot be added for it here. Show all employers to add one."
                : "A vacancy belongs to an employer. Add the employer first, then its vacancies."
            }
            today={today()}
            canEdit={canEdit}
            canDelete={canDelete}
          />
        )}
      </PageContainer>
    </VacancyLive>
  )
}
