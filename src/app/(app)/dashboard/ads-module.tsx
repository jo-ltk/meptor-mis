import { Suspense } from "react"
import Link from "next/link"
import { PlusIcon } from "lucide-react"
import { PageContainer } from "@/components/page-header"
import { PageHero } from "@/components/page-hero"
import { PeriodFilter } from "@/components/period-filter"
import { LinkTabs } from "@/components/sdk/link-tabs"
import { buttonVariants } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { requireCurrentOrgId } from "@/db/rls"
import { today } from "@/lib/dates"
import { LEAD_TYPES, PAID_PLATFORM_LABEL, type LeadType } from "@/lib/domain"
import { orgRenderContext } from "@/lib/org-render-context"
import { organisationPageData } from "@/lib/organisation-context"
import { first, rangeFromParams, type SearchParams } from "@/lib/period"
import { can } from "@/lib/permissions"
import { addLeadPath, LEAD_WORDS } from "@/lib/recruitment/lead-view"
import { requirePage } from "@/lib/session"
import { AdSpendPanel } from "./ad-spend-panel"
import { LeadDesk } from "./leads/lead-desk"

export type AdsPlatform = "meta" | "google"

export const ADS_TABS: Record<LeadType, string> = { candidate: "Candidates", employer: "Employers", hr_service: "HR Services" }
export const adsTab = (sp: SearchParams): LeadType => LEAD_TYPES.find((t) => t === first(sp.tab)) ?? "candidate"

/**
 * Meta Ads and Google Ads: the same page twice. What was spent and what came back on top, and below it the enquiries of that platform
 * in the very lists staff know from Candidates, Employers and HR Services. "Other" (non-paid sources) is part of neither.
 */
export async function AdsPage({ platform, searchParams }: { platform: AdsPlatform; searchParams: Promise<SearchParams> }) {
  const user = await requirePage("reports:view")
  const sp = await searchParams
  const type = adsTab(sp)
  const { one } = LEAD_WORDS[type]
  const { period, weekStartDay } = await organisationPageData(
    "ads-period",
    user,
    [JSON.stringify([sp.period, sp.from, sp.to])],
    async () => {
      const { settings } = await orgRenderContext(user.id, requireCurrentOrgId())
      return {
        period: rangeFromParams(sp, today(settings.timeZone), settings.weekStartDay, settings.fyStartMonth),
        weekStartDay: settings.weekStartDay,
      }
    },
  )
  // Tabs keep the chosen period but start a fresh list (no stale search, filter or open record).
  const href = (tab: LeadType) => {
    const q = new URLSearchParams({ tab })
    for (const k of ["period", "from", "to"]) if (first(sp[k])) q.set(k, first(sp[k])!)
    return `/dashboard/${platform}-ads?${q}`
  }
  return (
    <PageContainer>
      <PageHero
        title={PAID_PLATFORM_LABEL[platform]}
        subtitle="What the ads cost, what came back, and who to call next."
        className="py-4 sm:py-4 lg:py-4"
        filters={<PeriodFilter {...period} weekStartsOn={weekStartDay} />}
        action={
          can(user.role, "imports:manage") && (
            <Link href={addLeadPath(type, platform)} className={buttonVariants({ size: "lg" })}>
              <PlusIcon />
              Add {one}
            </Link>
          )
        }
      />
      <Suspense fallback={<Skeleton className="h-80 w-full rounded-2xl" />}>
        <AdSpendPanel platform={platform} searchParams={searchParams} />
      </Suspense>
      <LinkTabs
        value={type}
        label={`${PAID_PLATFORM_LABEL[platform]} enquiries`}
        items={LEAD_TYPES.map((t) => ({ value: t, label: ADS_TABS[t], href: href(t) }))}
      />
      <Suspense key={type} fallback={<Skeleton className="h-96 w-full rounded-2xl" />}>
        <LeadDesk type={type} searchParams={searchParams} platform={platform} />
      </Suspense>
    </PageContainer>
  )
}
