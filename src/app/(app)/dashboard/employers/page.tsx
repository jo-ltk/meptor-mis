import { Suspense } from "react"
import type { Metadata } from "next"
import Link from "next/link"
import { PlusIcon } from "lucide-react"
import { BdCursorPager } from "@/components/business-development/shared"
import { PageContainer } from "@/components/page-header"
import { PageHero } from "@/components/page-hero"
import { PageSkeleton } from "@/components/page-skeleton"
import { Button } from "@/components/ui/button"
import { requireCurrentOrgId } from "@/db/rls"
import { clientProfile } from "@/lib/client-profile"
import { formatRangeShort, today as todayFn } from "@/lib/dates"
import { isModuleEnabledFor } from "@/lib/modules/access"
import { orgRenderContext } from "@/lib/org-render-context"
import { organisationPageData } from "@/lib/organisation-context"
import { first, rangeFromParams, type SearchParams } from "@/lib/period"
import { can } from "@/lib/permissions"
import { ARCHIVED_MATCH_LIMIT, employerList, employerSuggestions } from "@/lib/recruitment/employer-list"
import { employerQuery } from "@/lib/recruitment/employer-view"
import { requireModulePage, requirePage, requirePartPage } from "@/lib/session"
import { EmployerList } from "./employer-list"
import { EmployersMenu } from "./employers-menu"

export const metadata: Metadata = { title: "Employers" }

export default function Page({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return (
    <Suspense fallback={<PageSkeleton variant="table" />}>
      <Employers searchParams={searchParams} />
    </Suspense>
  )
}

async function Employers({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requirePage("reports:view")
  await requireModulePage("recruitment")
  await requirePartPage("employers")
  const sp = await searchParams
  const query = employerQuery((k) => first(sp[k]))
  const cursor = first(sp.lcursor) ?? null
  const canEdit = can(user.role, "imports:manage")
  // Every employer, unless the page was opened from a report of one period.
  const byPeriod = first(sp.scope) !== "all" && !!(first(sp.period) || (first(sp.from) && first(sp.to)))
  const parts = JSON.stringify([query, cursor, byPeriod && [sp.period, sp.from, sp.to].map(first), canEdit])

  const { list, suggestions, today, range, onHold } = await organisationPageData("employers", user, [parts], async (tx) => {
    const organisationId = requireCurrentOrgId()
    const { settings } = await orgRenderContext(user.id, organisationId)
    const today = todayFn(settings.timeZone)
    const range = byPeriod ? rangeFromParams(sp, today, settings.weekStartDay, settings.fyStartMonth).range : null
    const scope = { organisationId, isDemo: settings.dataMode === "demo" }
    const list = await employerList(tx, {
      ...scope,
      ...query,
      today,
      overdueIncludesOnHold: settings.overdueIncludesOnHold,
      period: range,
      cursor,
    })
    const suggestions = canEdit ? await employerSuggestions(tx, scope) : { industries: [], owners: [] }
    return { list, suggestions, today, range, onHold: settings.overdueIncludesOnHold }
  })
  // The two workflows keep separate records; this only offers to look the company up there.
  const showBusinessDevelopment =
    can(user.role, "bd:view") && clientProfile() !== "recruitment" && (await isModuleEnabledFor(user, "business-development"))
  const params = Object.fromEntries(Object.entries(sp).flatMap(([k, v]) => (first(v) ? [[k, first(v)!]] : [])))
  const { lead: focusId, ...listParams } = params

  return (
    <PageContainer>
      <PageHero
        title="Employers"
        subtitle="See who is hiring, who to call and what to do next."
        action={
          <div className="flex gap-2 max-md:[&>*]:flex-1">
            <EmployersMenu canImport={canEdit} canExport={can(user.role, "reports:export")} />
            {canEdit && (
              <Button nativeButton={false} size="lg" render={<Link href="/dashboard/leads/new?type=employer" />}>
                <PlusIcon />
                Add employer
              </Button>
            )}
          </div>
        }
      />
      <EmployerList
        rows={list.rows}
        archived={list.archived.slice(0, ARCHIVED_MATCH_LIMIT)}
        archivedNote={
          list.archived.length > ARCHIVED_MATCH_LIMIT
            ? `The ${ARCHIVED_MATCH_LIMIT} most recently archived matches. Search for more letters to see others.`
            : "Not in the list, counts or reports. An administrator can restore them from Archived records."
        }
        total={list.total}
        query={query}
        counts={list.counts}
        stages={list.stages}
        owners={list.owners}
        period={range && formatRangeShort(range)}
        params={listParams}
        today={today}
        overdueIncludesOnHold={onHold}
        focusId={focusId}
        suggestions={{ industries: suggestions.industries, owners: [...new Set([...suggestions.owners, user.name])] }}
        withVacancies={list.withVacancies}
        showBusinessDevelopment={showBusinessDevelopment}
        canEdit={canEdit}
        canArchive={can(user.role, "records:archive")}
        pager={
          <BdCursorPager
            total={list.total}
            start={list.offset}
            shown={list.rows.length}
            prevCursor={list.prevCursor}
            nextCursor={list.nextCursor}
            params={listParams}
            path="/dashboard/employers"
            cursorParam="lcursor"
          />
        }
      />
    </PageContainer>
  )
}
