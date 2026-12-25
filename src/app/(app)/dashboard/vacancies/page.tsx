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
import { inView, stepCounts, VACANCY_PAGE, VACANCY_VIEWS, vacancyState, type VacancyView } from "@/lib/recruitment/vacancy-view"
import { requireModulePage, requirePage } from "@/lib/session"
import { AddVacancyButton, VacancyList } from "./vacancy-list"
import { VacancyCounts, VacancyLive } from "./vacancy-live"
import { openFigures, type VacancyRest, type VacancySummary } from "./vacancy-live-state"
import type { VacancyRow } from "./vacancy-parts"

/** Sent although they may not be on screen, so that a save which moves a vacancy to another tab is still confirmed. */
const LAST_CHANGED = 30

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
  const presetEmployer = first(sp.employer) ?? ""
  // Opened from an employer record ("Add / edit vacancies"): that employer's vacancies, open and closed, are listed so
  // they can be edited or closed there, not a blank list of every employer's open vacancies.
  const rawStatus = first(sp.status)
  const view = VACANCY_VIEWS.find((x) => x === rawStatus) ?? ((!rawStatus && presetEmployer ? "all" : "open") satisfies VacancyView)
  const search = (first(sp.q) ?? "").trim()
  const q = search.toLowerCase()
  const data = await organisationPageData("vacancies", user, [], (tx) => vacanciesPageData(tx, requireCurrentOrgId()))
  const canEdit = can(user.role, "leads:edit")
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
      inView(view, vacancyState(v, stepCounts(v.submissions))) &&
      (!q || [v.title, v.employerName, v.location, v.requirements].some((x) => x?.toLowerCase().includes(q))),
  )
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
  const row = (v: (typeof scoped)[number]): VacancyRow => ({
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
  const focus = first(sp.add) ? "add" : first(sp.vacancy)
  const focused = data.vacancies.find((v) => v.id === focus)
  const rows = shown.slice(0, Math.max(VACANCY_PAGE, Number(first(sp.show)) || 0))
  const lastChanged = scoped.toSorted((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1)).slice(0, LAST_CHANGED)
  const sentIds = new Set([...rows, ...lastChanged, ...(focused ? [focused] : [])].map((v) => v.id))
  const sent = scoped.filter((v) => sentIds.has(v.id))
  const others = scoped.filter((v) => !sentIds.has(v.id))
  const states = others.map((v) => vacancyState(v, stepCounts(v.submissions)))
  const rest: VacancyRest = {
    ...openFigures(others),
    views: Object.fromEntries(VACANCY_VIEWS.map((x) => [x, states.filter((s) => inView(x, s)).length])) as VacancyRest["views"],
  }
  // Header counts follow the same scope as the list; global counts above one employer's list read as theirs.
  // While scoped to a known employer, the Add form only offers that employer, so a vacancy added here can
  // never land invisibly under a different employer. Edit forms keep the full list (moving a vacancy stays possible).
  const addEmployers = employerFilter ? data.employers.filter((e) => e.id === employerFilter) : data.employers

  return (
    <VacancyLive vacancies={sent.map(summary)} rest={rest}>
      <PageContainer>
        <PageHero
          title="Vacancies"
          subtitle="Jobs your employers want to fill, and what to do next for each one."
          chips={<VacancyCounts />}
          tools={canEdit && !data.schemaMissing && <AddVacancyButton />}
          className="py-4 sm:py-4 lg:py-4"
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
            total={shown.length}
            focus={focus}
            focusRow={focused ? row(focused) : null}
            figures={Object.fromEntries(sent.filter((v) => v.submissions.length).map((v) => [v.id, stepCounts(v.submissions)]))}
            view={view}
            search={search}
            employerId={employerFilter}
            employerName={employerFilterName}
            employers={data.employers}
            addEmployers={addEmployers}
            emptyText={
              scoped.length
                ? null
                : employerFilter
                  ? employerFilterName
                    ? `Nothing is recorded for ${employerFilterName} yet.`
                    : "This employer may be archived or no longer exist."
                  : canEdit
                    ? "Write down a job an employer wants to fill. Then share CVs for it and follow each candidate until they join."
                    : "Vacancies appear here as soon as a manager adds them."
            }
            noEmployer={
              employerFilter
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
