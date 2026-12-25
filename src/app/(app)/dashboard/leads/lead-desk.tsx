import { HoverLink as Link } from "@/components/hover-link"
import { PlusIcon, UploadIcon } from "lucide-react"
import { BdCursorPager } from "@/components/business-development/shared"
import { PageContainer } from "@/components/page-header"
import { PageHero } from "@/components/page-hero"
import { buttonVariants } from "@/components/ui/button"
import type { DbOrTx } from "@/db"
import { requireCurrentOrgId } from "@/db/rls"
import { clientProfile } from "@/lib/client-profile"
import { formatRangeShort, today as todayFn } from "@/lib/dates"
import type { LeadType } from "@/lib/domain"
import { isModuleEnabledFor } from "@/lib/modules/access"
import { moduleForLeadType, partForLeadType } from "@/lib/modules/registry"
import { orgRenderContext } from "@/lib/org-render-context"
import { organisationPageData } from "@/lib/organisation-context"
import { first, rangeFromParams, type SearchParams } from "@/lib/period"
import { can, leadPermission } from "@/lib/permissions"
import { candidateList, candidateSuggestions } from "@/lib/recruitment/candidate-list"
import { candidateQuery } from "@/lib/recruitment/candidate-view"
import { employerList, employerSuggestions } from "@/lib/recruitment/employer-list"
import { employerQuery } from "@/lib/recruitment/employer-view"
import { hrServiceList, hrServiceSuggestions } from "@/lib/recruitment/hr-service-list"
import { hrServiceQuery } from "@/lib/recruitment/hr-service-view"
import { ARCHIVED_MATCH_LIMIT, type LeadListInput, type LeadScope } from "@/lib/recruitment/lead-list"
import { addLeadPath, LEAD_WORDS } from "@/lib/recruitment/lead-view"
import { requireModulePage, requirePage, requirePartPage } from "@/lib/session"
import type { AdsPlatform } from "../ads-module"
import { CandidateList } from "../candidates/candidate-list"
import { EmployerList } from "../employers/employer-list"
import { HrServiceList } from "../hr-services/hr-service-list"
import { LeadsMenu } from "./leads-menu"

/** What each type reads: its filters from the URL, one page of records, and the words offered while typing. */
const SOURCES = {
  candidate: { query: candidateQuery, list: candidateList, suggest: candidateSuggestions },
  employer: { query: employerQuery, list: employerList, suggest: employerSuggestions },
  hr_service: { query: hrServiceQuery, list: hrServiceList, suggest: hrServiceSuggestions },
}
type Source<T extends LeadType> = (typeof SOURCES)[T]
type Loaded<T extends LeadType> = {
  type: T
  query: ReturnType<Source<T>["query"]>
  list: Awaited<ReturnType<Source<T>["list"]>>
  used: Awaited<ReturnType<Source<T>["suggest"]>>
}

/** The list of one type. On an Ads page (`platform`) it holds that platform's records only. */
export async function LeadDesk({
  type,
  searchParams,
  platform,
}: {
  type: LeadType
  searchParams: Promise<SearchParams>
  platform?: AdsPlatform
}) {
  const user = await requirePage(platform ? "reports:view" : leadPermission(type, "view"))
  if (!platform) {
    // The Ads pages show every type of their own platform; these pages belong to their module.
    await requireModulePage(moduleForLeadType(type)!)
    const part = partForLeadType(type)
    if (part) await requirePartPage(part)
  }
  const sp = await searchParams
  const source = SOURCES[type]
  const query = source.query((k) => first(sp[k]))
  const cursor = first(sp.lcursor) ?? null
  const canEdit = can(user.role, leadPermission(type, "edit"))
  const canImport = can(user.role, "imports:manage")
  // Everyone, unless the page was opened from a report of one period.
  const byPeriod = first(sp.scope) !== "all" && !!(first(sp.period) || (first(sp.from) && first(sp.to)))
  const parts = [type, platform ?? "", JSON.stringify([query, cursor, byPeriod && [sp.period, sp.from, sp.to].map(first), canEdit])]

  const { today, range, onHold, ...read } = await organisationPageData("lead-desk", user, parts, async (tx) => {
    const organisationId = requireCurrentOrgId()
    const { settings } = await orgRenderContext(user.id, organisationId)
    const today = todayFn(settings.timeZone)
    const range = byPeriod ? rangeFromParams(sp, today, settings.weekStartDay, settings.fyStartMonth).range : null
    const scope = { organisationId, isDemo: settings.dataMode === "demo" }
    const input = { ...scope, ...query, today, overdueIncludesOnHold: settings.overdueIncludesOnHold, period: range, platform, cursor }
    const list = await (source.list as (db: DbOrTx, input: LeadListInput<string>) => Promise<unknown>)(tx, input)
    const used = canEdit ? await (source.suggest as (db: DbOrTx, scope: LeadScope) => Promise<unknown>)(tx, scope) : null
    return { list, used, today, range, onHold: settings.overdueIncludesOnHold }
  })
  // `type` chose the source above, so the parts belong together.
  const loaded = { type, query, ...read } as unknown as { [T in LeadType]: Loaded<T> }[LeadType]

  const params = Object.fromEntries(Object.entries(sp).flatMap(([k, v]) => (first(v) ? [[k, first(v)!]] : [])))
  const { lead: focusId, ...listParams } = params
  const page = platform ? `/dashboard/${platform}-ads` : LEAD_WORDS[type].path
  const url = (keep: Record<string, string | undefined>) => {
    const qs = new URLSearchParams(Object.entries(keep).filter((x): x is [string, string] => !!x[1])).toString()
    return qs ? `${page}?${qs}` : page
  }
  const { period, from, to, tab, ...filters } = listParams
  // The figures above an Ads list keep their period when the list itself shows every date.
  const kept = platform ? { tab, period, from, to, scope: "all" } : {}
  const only = platform ? `platform=${platform}` : ""
  const { list } = loaded
  const shared = {
    total: list.total,
    counts: list.counts,
    stages: list.stages,
    owners: list.owners,
    archivedMore: list.archived.length > ARCHIVED_MATCH_LIMIT,
    period: range && formatRangeShort(range),
    params: listParams,
    links: {
      page,
      clear: url(kept),
      anyDate: url({ ...filters, lcursor: undefined, scope: undefined, ...kept }),
      add: addLeadPath(type, platform),
      import: !canImport ? null : only ? `/dashboard/imports?${only}` : "/dashboard/imports",
    },
    today,
    overdueIncludesOnHold: onHold,
    focusId,
    canEdit,
    canArchive: can(user.role, "records:archive"),
  }
  const team = loaded.used?.team ?? []
  const slots = {
    // Statistics, import and export all need the report permissions: nothing is left in the menu without them.
    menu: can(user.role, "reports:view") && (
      <>
        {shared.links.import && (
          <Link href={shared.links.import} className={buttonVariants({ variant: "outline", size: "lg", className: "max-sm:hidden" })}>
            <UploadIcon />
            Import
          </Link>
        )}
        <LeadsMenu
          links={{
            import: shared.links.import,
            statistics: `${page}/statistics${platform ? `?tab=${type}` : ""}`,
            export: can(user.role, "reports:export") ? `/api/exports/leads?type=${type}${only && `&${only}`}&format=xlsx` : null,
          }}
        />
      </>
    ),
    pager: (
      <BdCursorPager
        total={list.total}
        start={list.offset}
        shown={list.rows.length}
        prevCursor={list.prevCursor}
        nextCursor={list.nextCursor}
        params={listParams}
        path={page}
        cursorParam="lcursor"
      />
    ),
  }
  // A new list for each type: an open record or a half-typed search must not carry over.
  const key = `${page}:${type}`
  switch (loaded.type) {
    case "candidate":
      return (
        <CandidateList
          key={key}
          {...shared}
          {...slots}
          query={loaded.query}
          rows={loaded.list.rows}
          archived={loaded.list.archived.slice(0, ARCHIVED_MATCH_LIMIT)}
          suggestions={{ jobRoles: loaded.used?.jobRoles ?? [], team }}
        />
      )
    case "employer":
      return (
        <EmployerList
          key={key}
          {...shared}
          {...slots}
          query={loaded.query}
          rows={loaded.list.rows}
          archived={loaded.list.archived.slice(0, ARCHIVED_MATCH_LIMIT)}
          suggestions={{ industries: loaded.used?.industries ?? [], team }}
          withVacancies={loaded.list.withVacancies}
          // The two workflows keep separate records; this only offers to look the company up there.
          showBusinessDevelopment={
            can(user.role, "bd:view") && clientProfile() !== "recruitment" && (await isModuleEnabledFor(user, "business-development"))
          }
        />
      )
    case "hr_service":
      return (
        <HrServiceList
          key={key}
          {...shared}
          {...slots}
          query={loaded.query}
          rows={loaded.list.rows}
          archived={loaded.list.archived.slice(0, ARCHIVED_MATCH_LIMIT)}
          suggestions={{ services: loaded.used?.services ?? [], team }}
        />
      )
  }
}

const HERO: Record<LeadType, { title: string; subtitle: string }> = {
  candidate: { title: "Candidates", subtitle: "Find a candidate, see where they stand and plan what to do next." },
  employer: { title: "Employers", subtitle: "See who is hiring, who to call and what to do next." },
  hr_service: {
    title: "Other HR services",
    subtitle: "Companies that asked for payroll, compliance or other HR help. Do the next step on each one.",
  },
}

/** Candidates, Employers and HR Services: the same page, for another type. */
export async function LeadPage({ type, searchParams }: { type: LeadType; searchParams: Promise<SearchParams> }) {
  const user = await requirePage(leadPermission(type, "view"))
  return (
    <PageContainer>
      <PageHero
        phoneBar
        {...HERO[type]}
        tools={
          can(user.role, leadPermission(type, "edit")) && (
            <Link href={LEAD_WORDS[type].add} className={buttonVariants({ size: "lg" })}>
              <PlusIcon />
              Add {LEAD_WORDS[type].one}
            </Link>
          )
        }
      />
      <LeadDesk type={type} searchParams={searchParams} />
    </PageContainer>
  )
}
