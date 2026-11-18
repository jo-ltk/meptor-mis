import { Suspense } from "react"
import { BriefcaseBusinessIcon, ChartLineIcon, CircleCheckIcon, HandshakeIcon, InfoIcon, TargetIcon, UserCheckIcon, UsersIcon, WalletIcon } from "lucide-react"
import { DataFreshness } from "@/components/data-freshness"
import { KpiCard } from "@/components/dashboard/kpi-card"
import { LatestImports } from "@/components/dashboard/latest-imports"
import { NoDataEmpty } from "@/components/empty-state"
import { PageContainer } from "@/components/page-header"
import { HeroChip, PageHero } from "@/components/page-hero"
import { PageSkeleton } from "@/components/page-skeleton"
import { PeriodFilter } from "@/components/period-filter"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { formatLongDate, formatRangeShort } from "@/lib/dates"
import { formatInt, formatMoney, formatPct, pctChange } from "@/lib/format"
import { reportContext } from "@/lib/page-context"
import { PRESETS, type SearchParams } from "@/lib/period"
import { basisNote, dashboard } from "@/lib/reporting/reports"
import { DashboardCharts } from "./dashboard-charts"

type Props = { searchParams: Promise<SearchParams> }

export default function DashboardPage(props: Props) {
  return (
    <Suspense fallback={<PageSkeleton cards={8} charts={4} />}>
      <Dashboard {...props} />
    </Suspense>
  )
}

/** "+12 vs previous period" with a true minus sign. */
function diffSentence(cur: number | null, prev: number | null, fmt: (n: number) => string = formatInt) {
  if (cur === null || prev === null) return null
  const d = cur - prev
  return (
    <>
      <b>
        {d > 0 ? "+" : d < 0 ? "−" : ""}
        {fmt(Math.abs(d))}
      </b>{" "}
      vs previous period
    </>
  )
}

async function Dashboard({ searchParams }: Props) {
  const ctx = await reportContext(searchParams)
  const d = dashboard(ctx.engine, ctx.range)
  const k = d.kpis
  const denied = ctx.sp.denied === "1"
  const periodLabel = PRESETS.find((p) => p.value === ctx.preset)?.label ?? "Custom dates"
  const periodName = formatRangeShort(ctx.range)

  // Money is shown per currency – never combined. The base currency leads; others go to the footer.
  const base = d.money.find((m) => m.currency === d.baseCurrency) ?? d.money[0]
  const others = d.money.filter((m) => m !== base)
  const basePrev = base ? (d.moneyPrev.find((m) => m.currency === base.currency)?.collected ?? null) : null
  const withTarget = d.money.find((m) => m.currency === d.baseCurrency && m.target) ?? d.money.find((m) => m.target)

  return (
    <PageContainer>
      <PageHero
        eyebrow={formatLongDate(ctx.today)}
        title="Dashboard"
        subtitle={periodName}
        chips={
          <>
            <DataFreshness imports={ctx.imports} today={ctx.today} />
            <HeroChip label="Period" value={periodLabel} />
            {withTarget && <HeroChip label="Income vs target" value={formatPct(withTarget.achievement)} />}
          </>
        }
        filters={<PeriodFilter preset={ctx.preset} range={ctx.range} weekStartsOn={ctx.settings.weekStartDay} />}
      />
      {denied && (
        <Alert variant="info">
          <InfoIcon />
          <AlertDescription>Your role does not have access to that page.</AlertDescription>
        </Alert>
      )}
      {!d.hasData ? (
        <NoDataEmpty canImport={ctx.canImport} />
      ) : (
        <>
          <section aria-label="Key figures" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <KpiCard
              label="Candidate enquiries"
              icon={UsersIcon}
              href="/candidates"
              value={formatInt(k.candidateEnquiries.value)}
              delta={pctChange(k.candidateEnquiries.value, k.candidateEnquiries.previous)}
              comparison={diffSentence(k.candidateEnquiries.value, k.candidateEnquiries.previous)}
            />
            <KpiCard
              label="Employer enquiries"
              icon={BriefcaseBusinessIcon}
              href="/employers"
              value={formatInt(k.employerEnquiries.value)}
              delta={pctChange(k.employerEnquiries.value, k.employerEnquiries.previous)}
              comparison={diffSentence(k.employerEnquiries.value, k.employerEnquiries.previous)}
            />
            <KpiCard
              label="HR service enquiries"
              icon={HandshakeIcon}
              href="/hr-services"
              value={formatInt(k.hrEnquiries.value)}
              delta={pctChange(k.hrEnquiries.value, k.hrEnquiries.previous)}
              comparison={diffSentence(k.hrEnquiries.value, k.hrEnquiries.previous)}
            />
            <KpiCard
              label="Overall conversion rate"
              icon={ChartLineIcon}
              value={k.conversionRate.value === null ? null : formatPct(k.conversionRate.value)}
              delta={pctChange(k.conversionRate.value, k.conversionRate.previous)}
              comparison={
                <>
                  Previous period <b>{formatPct(k.conversionRate.previous)}</b> · won ÷ enquiries
                </>
              }
            />
            <KpiCard
              label="Candidates joined"
              icon={UserCheckIcon}
              value={formatInt(k.candidatesJoined.value)}
              delta={pctChange(k.candidatesJoined.value, k.candidatesJoined.previous)}
              comparison={diffSentence(k.candidatesJoined.value, k.candidatesJoined.previous)}
            />
            <KpiCard
              label="Employer placements"
              icon={CircleCheckIcon}
              value={formatInt(k.employerPlacements.value)}
              delta={pctChange(k.employerPlacements.value, k.employerPlacements.previous)}
              comparison={diffSentence(k.employerPlacements.value, k.employerPlacements.previous)}
            />
            <KpiCard
              label="Collected income"
              icon={WalletIcon}
              href="/income"
              meta={base?.currency}
              value={base ? formatMoney(base.collected, base.currency) : null}
              delta={base ? pctChange(base.collected, basePrev) : null}
              comparison={
                base && (
                  <>
                    {diffSentence(base.collected, basePrev, (n) => formatMoney(n, base.currency))} · by payment date
                  </>
                )
              }
              footer={others.length ? others.slice(0, 3).map((m) => ({ label: `Collected (${m.currency})`, value: formatMoney(m.collected, m.currency) })) : undefined}
              footerInset
            />
            <KpiCard
              label="Target achievement"
              icon={TargetIcon}
              meta={withTarget ? withTarget.currency : undefined}
              value={withTarget ? formatPct(withTarget.achievement) : null}
              emptyText="No target set for this period. Add targets through Excel imports."
              comparison={
                withTarget && (
                  <>
                    <b>{formatMoney(withTarget.collected, withTarget.currency)}</b> of {formatMoney(withTarget.target, withTarget.currency)}
                  </>
                )
              }
              target={withTarget?.target ? { actual: withTarget.collected, target: withTarget.target, format: (n) => formatMoney(n, withTarget.currency, { compact: true }) } : null}
              footer={
                d.money.filter((m) => m.target && m !== withTarget).length
                  ? d.money
                      .filter((m) => m.target && m !== withTarget)
                      .slice(0, 3)
                      .map((m) => ({ label: `${m.currency} vs target`, value: formatPct(m.achievement) }))
                  : undefined
              }
            />
          </section>
          <p className="-mt-2 text-caption text-muted-foreground">
            <InfoIcon className="mr-1 inline size-3.5 align-text-bottom" aria-hidden />
            {basisNote(d.basis)} Stages count in the period a lead first reached them (or a later stage).
            {d.money.length > 1 && " Income is shown per currency and never combined."}
          </p>
          <DashboardCharts d={d} periodName={periodName} />
          <LatestImports imports={ctx.imports} today={ctx.today} timeZone={ctx.settings.timeZone} canImport={ctx.canImport} />
        </>
      )}
    </PageContainer>
  )
}
