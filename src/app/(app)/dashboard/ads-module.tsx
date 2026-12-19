import { LinkTabs } from "@/components/sdk/link-tabs"
import { reportContext } from "@/lib/page-context"
import { LEAD_TYPE_LABEL, LEAD_TYPES, PAID_PLATFORM_LABEL, type LeadType } from "@/lib/domain"
import { first, type SearchParams } from "@/lib/period"
import { AdSpendPanel } from "./ad-spend-panel"
import { LeadModule } from "./lead-module"

export type AdsPlatform = "meta" | "google"

/** Tab names of the two Ads modules; the labels follow the client's workbook (Candidate Leads, Employer Leads, HR Services). */
const TABS: { value: string; type: LeadType; label: string }[] = LEAD_TYPES.map((type) => ({
  value: type,
  type,
  label: type === "hr_service" ? "HR Services" : `${LEAD_TYPE_LABEL[type]} Leads`,
}))

/**
 * Meta Ads and Google Ads: the same module twice. Each instance receives only its own platform's leads (see
 * `loadEngine({ platform })`), so counts, conversion rates, stages, follow-ups, filters, imports and exports never mix.
 * "Other" (non-paid sources) is not part of either module.
 */
export async function AdsModule({
  platform,
  path,
  searchParams,
}: {
  platform: AdsPlatform
  path: string
  searchParams: Promise<SearchParams>
}) {
  const sp = await searchParams
  const tab = TABS.find((t) => t.value === first(sp.tab)) ?? TABS[0]
  // Tabs keep the chosen period but start a fresh list (no stale search, scope or lead selection).
  const keep = new URLSearchParams()
  for (const [k, v] of Object.entries(sp)) if (typeof v === "string" && !["tab", "scope", "lead", "q", "lcursor"].includes(k)) keep.set(k, v)
  void reportContext(searchParams, { platform }).catch(() => {})
  void reportContext(searchParams, { platform, leadTypes: [tab.type], money: false }).catch(() => {})
  const href = (value: string) => {
    const p = new URLSearchParams(keep)
    p.set("tab", value)
    return `${path}?${p}`
  }
  return (
    <LeadModule
      key={tab.value}
      type={tab.type}
      platform={platform}
      searchParams={searchParams}
      path={path}
      intro={
        <>
          <AdSpendPanel platform={platform} searchParams={searchParams} />
          <LinkTabs
            value={tab.value}
            label={`${PAID_PLATFORM_LABEL[platform]} lead types`}
            items={TABS.map((t) => ({ value: t.value, label: t.label, href: href(t.value) }))}
          />
        </>
      }
    />
  )
}
