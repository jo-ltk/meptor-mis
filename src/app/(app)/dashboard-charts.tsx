"use client"

import { useState } from "react"
import { ChartPieIcon, FunnelIcon, LayoutGridIcon, WalletIcon, type LucideIcon } from "lucide-react"
import { Tabs, TabsList, TabsPanel, TabsTab, TabsTabIcon } from "@ui-sdk/react/tabs"
import { BarsChart, DonutChart, FunnelChart, IncomeVsTargetChart, TrendChart } from "@/components/charts"
import { SERIES } from "@/components/dashboard/chart-colors"
import { CurrencySelect, MetricInfo } from "@/components/dashboard/sdk"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatInt, formatMoney, formatPct } from "@/lib/format"
import type { DashboardData } from "@/lib/reporting/reports"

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

export function DashboardCharts({ d, periodName }: { d: DashboardData; periodName?: string }) {
  const initial = d.currencies.includes(d.baseCurrency) ? d.baseCurrency : d.currencies[0]
  const [cur, setCur] = useState(initial)
  const [cur2, setCur2] = useState(initial)
  const totalEnquiries = d.platformTotals.reduce((a, p) => a + p.enquiries, 0)

  return (
    <section aria-labelledby="dashboard-analysis-title" className="flex min-w-0 flex-col gap-4">
      <h2 id="dashboard-analysis-title" className="sr-only">
        Analysis
      </h2>
      <Tabs defaultValue="overview" className="flex min-w-0 flex-col gap-4">
        <div>
          <TabsList
            aria-label="Dashboard sections"
            className="grid w-full grid-cols-4 gap-1 rounded-full border border-border bg-card p-1 shadow-card sm:inline-flex sm:w-auto"
          >
            {TABS.map((t) => (
              <TabsTab
                key={t.value}
                value={t.value}
                className="inline-flex h-9 min-w-0 cursor-default items-center justify-center gap-2 rounded-full px-2 text-label whitespace-nowrap text-muted-foreground transition-colors outline-none select-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 aria-selected:bg-primary aria-selected:text-primary-foreground aria-selected:hover:bg-primary sm:px-4"
              >
                <TabsTabIcon className="hidden sm:inline-flex">
                  <t.icon className="size-4" />
                </TabsTabIcon>
                {t.label}
              </TabsTab>
            ))}
          </TabsList>
        </div>

        <TabsPanel value="overview" className={GRID}>
          <IncomeVsTargetChart
            className="lg:col-span-2"
            title="Income versus target"
            description={`Collected income against monthly targets (${cur2}). Hatched = remaining to target. Currencies are never combined.`}
            action={<CurrencySelect value={cur2} options={d.currencies} onChange={setCur2} label="Income versus target currency" />}
            data={d.incomeTrend as Record<string, string | number>[]}
            currency={cur2}
            periodName={periodName}
          />
          <TrendChart
            title="Enquiry trend by source"
            description="All enquiries by enquiry date – Google, Meta and other sources"
            data={d.platformTrend}
            series={SOURCE_SERIES}
            stacked
            periodName={periodName}
          />
          <TrendChart
            title="Enquiries by lead type"
            description="Candidate, employer and HR-service enquiries per period"
            kind="line"
            data={d.enquiryTrend}
            series={[
              { key: "candidate", label: "Candidates", color: 1 },
              { key: "employer", label: "Employers", color: 2 },
              { key: "hr_service", label: "HR services", color: 4 },
            ]}
            periodName={periodName}
          />
        </TabsPanel>

        <TabsPanel value="sources" className={GRID}>
          <DonutChart
            title="Source share"
            description="All enquiries in the period by source"
            centerLabel="enquiries"
            data={d.platformTotals.map((p) => ({ key: p.platform, label: p.label, value: p.enquiries, color: SOURCE_COLOR[p.platform] ?? 4 }))}
            periodName={periodName}
          />
          <BarsChart title="Google versus Meta" description="Enquiries per lead type and source" data={d.platformByType} xKey="type" series={SOURCE_SERIES} periodName={periodName} />
          <SourceConversionCard rows={d.platformConversions} total={totalEnquiries} className="lg:col-span-2" />
        </TabsPanel>

        <TabsPanel value="pipeline" className={GRID}>
          <FunnelChart
            title="Candidate stage performance"
            description={`Leads that first reached each stage in the period (${d.candidateFunnel.enquiries.total} enquiries)`}
            rows={d.candidateFunnel.rows}
            periodName={periodName}
          />
          <FunnelChart
            title="Employer stage performance"
            description={`Employers that first reached each stage in the period (${d.employerFunnel.enquiries.total} enquiries)`}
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
            title="Monthly income"
            description={`Collected by payment date, per income type (${cur})`}
            action={<CurrencySelect value={cur} options={d.currencies} onChange={setCur} label="Monthly income currency" />}
            stacked
            currency={cur}
            data={d.incomeTrend as Record<string, string | number>[]}
            series={[
              { key: `candidate_${cur}`, label: "Candidate", color: 1 },
              { key: `employer_${cur}`, label: "Employer", color: 2 },
              { key: `hr_service_${cur}`, label: "HR services", color: 4 },
            ]}
            periodName={periodName}
          />
          <MoneySummaryCard money={d.money} className="lg:col-span-2" />
        </TabsPanel>
      </Tabs>
    </section>
  )
}

function SourceConversionCard({ rows, total, className }: { rows: DashboardData["platformConversions"]; total: number; className?: string }) {
  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle className="flex items-center gap-1.5">
          Conversions by source
          <MetricInfo label="conversions by source">Leads of any type that first reached their won stage in the period, divided by enquiries from the same source.</MetricInfo>
        </CardTitle>
        <CardDescription>Which channel turns enquiries into joined candidates, placements and won HR services</CardDescription>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Source</TableHead>
              <TableHead className="text-right">Enquiries</TableHead>
              <TableHead className="hidden text-right sm:table-cell">Share</TableHead>
              <TableHead className="text-right">Converted</TableHead>
              <TableHead className="text-right">Rate</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.platform}>
                <TableCell className="font-medium">{r.platform}</TableCell>
                <TableCell className="text-right tabular-nums">{formatInt(r.enquiries)}</TableCell>
                <TableCell className="hidden text-right text-muted-foreground tabular-nums sm:table-cell">{total ? formatPct((r.enquiries / total) * 100) : "—"}</TableCell>
                <TableCell className="text-right tabular-nums">{formatInt(r.converted)}</TableCell>
                <TableCell className="text-right font-medium tabular-nums">{r.enquiries ? formatPct((r.converted / r.enquiries) * 100) : "—"}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  )
}

function MoneySummaryCard({ money, className }: { money: DashboardData["money"]; className?: string }) {
  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle>Income by currency</CardTitle>
        <CardDescription>Collected in the period by payment date, target, achievement and invoiced amounts still unpaid at period end</CardDescription>
      </CardHeader>
      <CardContent>
        {money.length ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Currency</TableHead>
                <TableHead className="text-right">Collected</TableHead>
                <TableHead className="hidden text-right sm:table-cell">Target</TableHead>
                <TableHead className="text-right">Achievement</TableHead>
                <TableHead className="text-right">Outstanding</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {money.map((m) => (
                <TableRow key={m.currency}>
                  <TableCell className="font-medium">{m.currency}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatMoney(m.collected, m.currency)}</TableCell>
                  <TableCell className="hidden text-right text-muted-foreground tabular-nums sm:table-cell">{m.target ? formatMoney(m.target, m.currency) : "No target"}</TableCell>
                  <TableCell className="text-right font-medium tabular-nums">{formatPct(m.achievement)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatMoney(m.outstanding, m.currency)}</TableCell>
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
