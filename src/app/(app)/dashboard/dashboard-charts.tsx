"use client"

import { useState } from "react"
import { ChartPieIcon, FunnelIcon, LayoutGridIcon, WalletIcon, type LucideIcon } from "lucide-react"
import { Tabs, TabsList, TabsPanel, TabsTab, TabsTabIcon } from "@ui-sdk/react/tabs"
import { BarsChart, DonutChart, FunnelChart, IncomeVsTargetChart, preloadChartPlots, TrendChart } from "@/components/charts"
import { SERIES } from "@/components/dashboard/chart-colors"
import { CurrencySelect, MetricInfo } from "@/components/dashboard/sdk"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { PlatformLabel, platformColor } from "@/components/sdk/platform"
import type { Platform } from "@/lib/domain"
import { cn } from "@/lib/utils"
import { formatInt, formatMoney, formatPct } from "@/lib/format"
import type { DashboardBdIncome, DashboardData, Unpaid } from "@/lib/reporting/reports"

const SOURCE_SERIES = [
  { key: "google", label: "Google", color: SERIES.google },
  { key: "meta", label: "Meta", color: SERIES.meta },
  { key: "other", label: "Other", color: SERIES.other },
]
const SOURCE_COLOR: Record<string, 1 | 2 | 4> = { google: SERIES.google, meta: SERIES.meta, other: SERIES.other }

type TabKey = "overview" | "sources" | "pipeline" | "income"
const TABS: { value: TabKey; label: string; icon: LucideIcon }[] = [
  { value: "overview", label: "Overview", icon: LayoutGridIcon },
  { value: "sources", label: "Sources", icon: ChartPieIcon },
  { value: "pipeline", label: "Pipeline", icon: FunnelIcon },
  { value: "income", label: "Income", icon: WalletIcon },
]

const GRID = "grid gap-4 *:min-w-0 lg:grid-cols-2"

export function DashboardCharts({
  d,
  bd,
  unpaid,
  periodName,
}: {
  unpaid?: UnpaidTotals
  d: DashboardData
  /** Business Development payments for the money charts; null when they could not be read, left out when this user has none. */
  bd?: DashboardBdIncome | null
  periodName?: string
}) {
  const currencies = [...new Set([...d.currencies, ...(bd?.currencies ?? [])])]
  const initial = currencies.includes(d.baseCurrency) ? d.baseCurrency : currencies[0]
  // One currency for every money chart on the page - currencies are never combined.
  const [cur, setCur] = useState(initial)
  const totalEnquiries = d.platformTotals.reduce((a, p) => a + p.enquiries, 0)

  return (
    <section aria-labelledby="dashboard-analysis-title" className="flex min-w-0 flex-col gap-4">
      <h2 id="dashboard-analysis-title" className="sr-only">
        Analysis
      </h2>
      <Tabs defaultValue="overview" className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TabsList
            aria-label="Dashboard sections"
            className="grid w-full grid-cols-4 gap-1 rounded-full border border-border bg-card p-1 shadow-card max-sm:[&>*]:h-11 sm:inline-flex sm:w-auto"
          >
            {TABS.map((t) => (
              <TabsTab
                key={t.value}
                value={t.value}
                onMouseEnter={preloadChartPlots}
                onFocus={preloadChartPlots}
                className="inline-flex h-11 min-w-0 cursor-default sm:h-9 items-center justify-center gap-2 rounded-full px-2 text-label whitespace-nowrap text-muted-foreground transition-colors outline-none select-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 aria-selected:bg-primary aria-selected:text-primary-foreground aria-selected:hover:bg-primary sm:px-4"
              >
                <TabsTabIcon className="hidden sm:inline-flex">
                  <t.icon className="size-4" />
                </TabsTabIcon>
                {t.label}
              </TabsTab>
            ))}
          </TabsList>
          {currencies.length > 1 && (
            <label className="inline-flex items-center gap-2 text-label text-muted-foreground">
              Currency
              <CurrencySelect value={cur} options={currencies} onChange={setCur} label="Currency for income charts" />
            </label>
          )}
        </div>

        <TabsPanel value="overview" className={GRID}>
          <IncomeVsTargetChart
            className="lg:col-span-2"
            title="Recruitment and HR income versus target"
            description={`Collected against monthly targets (${cur}). Targets are set for recruitment and HR services only${bd ? "; Business Development payments are on the Income tab" : ""}. Hatched = remaining to target.`}
            data={d.incomeTrend as Record<string, string | number>[]}
            currency={cur}
            periodName={periodName}
          />
          <EnquiryTrendCard d={d} periodName={periodName} />
        </TabsPanel>

        <TabsPanel value="sources" className={GRID}>
          <DonutChart
            title="Source share"
            description="All enquiries in the period by source"
            centerLabel="enquiries"
            data={d.platformTotals.map((p) => ({
              key: p.platform,
              label: p.label,
              value: p.enquiries,
              color: SOURCE_COLOR[p.platform] ?? 4,
            }))}
            periodName={periodName}
          />
          <BarsChart
            title="Enquiries by source"
            description="Enquiries per lead type and source"
            data={d.platformByType}
            xKey="type"
            series={SOURCE_SERIES}
            periodName={periodName}
          />
          <SourceConversionCard rows={d.platformConversions} total={totalEnquiries} className="lg:col-span-2" />
        </TabsPanel>

        <TabsPanel value="pipeline" className={GRID}>
          <FunnelChart
            title="Candidate stage performance"
            description={`Of the ${d.candidateFunnel.enquiries.total} enquiries in the period, how many reached each stage`}
            rows={d.candidateFunnel.rows}
            periodName={periodName}
          />
          <FunnelChart
            title="Employer stage performance"
            description={`Of the ${d.employerFunnel.enquiries.total} enquiries in the period, how many reached each stage`}
            rows={d.employerFunnel.rows}
            periodName={periodName}
          />
          <BarsChart
            className="lg:col-span-2"
            title="Other HR service performance"
            description="Enquiries and conversions per service type"
            horizontal
            height={Math.max(220, d.services.length * 52 + 40)}
            data={d.services}
            xKey="service"
            series={[
              { key: "enquiries", label: "Enquiries", color: 1 },
              { key: "converted", label: "Converted", color: 2 },
            ]}
            periodName={periodName}
          />
        </TabsPanel>

        <TabsPanel value="income" className={GRID}>
          <BarsChart
            className="lg:col-span-2"
            title={bd ? "Monthly income, all sources" : "Monthly recruitment and HR income"}
            description={
              bd
                ? `Collected by payment date (${cur}): recruitment, HR services and Business Development, reversals taken off`
                : `Collected by payment date, per income type (${cur}). ${bd === null ? BD_UNREAD : "Recruitment and HR services only."}`
            }
            stacked
            currency={cur}
            data={(bd?.trend ?? d.incomeTrend) as Record<string, string | number>[]}
            series={[
              { key: `candidate_${cur}`, label: "Candidate", color: 1 },
              { key: `employer_${cur}`, label: "Employer", color: 2 },
              { key: `hr_service_${cur}`, label: "HR services", color: 4 },
              ...(bd ? [{ key: `bd_${cur}`, label: "Business Development", color: 5 as const }] : []),
            ]}
            periodName={periodName}
          />
          <MoneySummaryCard money={d.money} bd={bd} unpaid={unpaid} className="lg:col-span-2" />
        </TabsPanel>
      </Tabs>
    </section>
  )
}

type TrendView = "source" | "type" | "compare"
const TREND_VIEWS: { value: TrendView; label: string }[] = [
  { value: "source", label: "By source" },
  { value: "type", label: "By lead type" },
  { value: "compare", label: "vs previous" },
]

/** Small segmented switch for a chart card's action slot. */
function ViewSwitch<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T
  options: { value: T; label: string }[]
  onChange: (v: T) => void
  label: string
}) {
  return (
    <div role="group" aria-label={label} className="flex w-full rounded-full border border-border bg-card p-0.5 sm:inline-flex sm:w-auto">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
          className="h-8 min-w-0 flex-1 rounded-full px-2 sm:h-7 sm:flex-none sm:px-2.5 text-xs font-medium whitespace-nowrap text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-primary aria-pressed:text-primary-foreground"
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** One enquiry trend instead of two near-duplicates: switch between source, lead type and the previous period. */
function EnquiryTrendCard({ d, periodName }: { d: DashboardData; periodName?: string }) {
  const [view, setView] = useState<TrendView>("source")
  const action = <ViewSwitch value={view} options={TREND_VIEWS} onChange={setView} label="Enquiry trend view" />
  if (view === "type")
    return (
      <TrendChart
        key="type"
        className="lg:col-span-2"
        title="Enquiry trend"
        description="Candidate, employer and HR-service enquiries per period"
        action={action}
        kind="line"
        data={d.enquiryTrend}
        series={[
          { key: "candidate", label: "Candidates", color: 1 },
          { key: "employer", label: "Employers", color: 2 },
          { key: "hr_service", label: "HR services", color: 4 },
        ]}
        periodName={periodName}
      />
    )
  if (view === "compare")
    return (
      <TrendChart
        key="compare"
        className="lg:col-span-2"
        title="Enquiry trend"
        description="All enquiries this period against the same point of the previous period"
        action={action}
        kind="line"
        data={d.compareTrend}
        series={[
          { key: "current", label: "This period", color: 1 },
          { key: "previous", label: "Previous period", color: 4 },
        ]}
        periodName={periodName}
      />
    )
  return (
    <TrendChart
      key="source"
      className="lg:col-span-2"
      title="Enquiry trend"
      description="All enquiries by enquiry date - Google, Meta and other sources"
      action={action}
      data={d.platformTrend}
      series={SOURCE_SERIES}
      stacked
      periodName={periodName}
    />
  )
}

/** Conversion rate per source as bars; numbers stay as labels. Bars are scaled to the best source. */
function SourceConversionCard({
  rows,
  total,
  className,
}: {
  rows: DashboardData["platformConversions"]
  total: number
  className?: string
}) {
  const rate = (r: (typeof rows)[number]) => (r.enquiries ? (r.converted / r.enquiries) * 100 : null)
  const best = Math.max(0, ...rows.map((r) => rate(r) ?? 0))
  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle className="flex items-center gap-1.5">
          Conversions by source
          <MetricInfo label="conversions by source">
            Leads of any type that first reached their won stage in the period, divided by enquiries from the same source.
          </MetricInfo>
        </CardTitle>
        <CardDescription>
          Which channel turns enquiries into joined candidates, placements and won HR services. Bars are scaled to the best source.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="grid gap-4">
          {rows.map((r) => {
            const rt = rate(r)
            const width = rt === null || best === 0 ? 0 : Math.max(2, (rt / best) * 100)
            return (
              <li key={r.key} className="grid gap-1.5">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 text-body-sm">
                  <PlatformLabel platform={r.key as Platform} label={r.platform} className="font-medium" />
                  <span className="text-muted-foreground tabular-nums">
                    {formatInt(r.converted)} of {formatInt(r.enquiries)} converted
                    {total > 0 && <span className="hidden sm:inline"> · {formatPct((r.enquiries / total) * 100)} of enquiries</span>}
                    <b className="ml-2 font-semibold text-foreground">{formatPct(rt)}</b>
                  </span>
                </div>
                <div
                  className="h-2 overflow-hidden rounded-full bg-muted"
                  role="img"
                  aria-label={`${r.platform}: ${formatPct(rt)} conversion rate`}
                >
                  <div
                    className={cn("h-full rounded-full", r.key === "other" && "opacity-70")}
                    style={{ width: `${width}%`, background: platformColor(r.key as Platform) }}
                  />
                </div>
              </li>
            )
          })}
        </ul>
      </CardContent>
    </Card>
  )
}

/** Business Development should be in the figure but could not be read. */
const BD_UNREAD = "Business Development payments could not be loaded, so this is recruitment and HR services only. Reload the page to try again."

/** Everything unpaid per currency, Business Development included, and when that is. */
type UnpaidTotals = { rows: Unpaid[]; when: string } | null

function MoneySummaryCard({
  money,
  bd,
  unpaid,
  className,
}: {
  money: DashboardData["money"]
  bd?: DashboardBdIncome | null
  unpaid?: UnpaidTotals
  className?: string
}) {
  // A currency only Business Development was paid in has a row too.
  const bdOnly = [...(bd?.period ?? []), ...(unpaid?.rows ?? [])].filter((x) => x.all !== 0 && !money.some((m) => m.currency === x.currency))
  const rows = [
    ...money,
    ...[...new Set(bdOnly.map((x) => x.currency))].map((currency) => ({ currency, collected: 0, target: 0, achievement: null, outstanding: 0 })),
  ]
  const inBd = (currency: string) => bd?.period.find((x) => x.currency === currency)
  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle>Income by currency</CardTitle>
        <CardDescription>
          {bd
            ? `Collected in the period by payment date. All income is the same total as Income, Weekly and Monthly MIS. Target and achievement are for recruitment and HR services. ${
                unpaid
                  ? `Outstanding is everything billed and not paid ${unpaid.when}, Business Development included.`
                  : "Outstanding is for recruitment and HR services only."
              }`
            : `${bd === null ? BD_UNREAD : "Recruitment and HR services only."} Collected in the period by payment date, target, achievement and invoiced amounts still unpaid at period end.`}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {rows.length ? (
          <Table stack>
            <TableHeader>
              <TableRow>
                <TableHead>Currency</TableHead>
                <TableHead className="text-right">{bd ? "Recruitment and HR" : "Collected"}</TableHead>
                {bd && <TableHead className="text-right">Business Development</TableHead>}
                {bd && <TableHead className="text-right">All income</TableHead>}
                <TableHead className="hidden text-right sm:table-cell">Target</TableHead>
                <TableHead className="text-right">Achievement</TableHead>
                <TableHead className="text-right">{unpaid ? `All outstanding ${unpaid.when}` : "Outstanding"}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((m) => (
                <TableRow key={m.currency}>
                  <TableCell className="font-medium">{m.currency}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatMoney(m.collected, m.currency)}</TableCell>
                  {bd && <TableCell className="text-right tabular-nums">{formatMoney(inBd(m.currency)?.bd ?? 0, m.currency)}</TableCell>}
                  {bd && <TableCell className="text-right font-medium tabular-nums">{formatMoney(inBd(m.currency)?.all ?? m.collected, m.currency)}</TableCell>}
                  <TableCell className="hidden text-right text-muted-foreground tabular-nums sm:table-cell">
                    {m.target ? formatMoney(m.target, m.currency) : "No target"}
                  </TableCell>
                  <TableCell className="text-right font-medium tabular-nums">{formatPct(m.achievement)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatMoney(unpaid?.rows.find((x) => x.currency === m.currency)?.all ?? m.outstanding, m.currency)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <p className="py-6 text-center text-body-sm text-muted-foreground">No income recorded yet.</p>
        )}
      </CardContent>
    </Card>
  )
}
