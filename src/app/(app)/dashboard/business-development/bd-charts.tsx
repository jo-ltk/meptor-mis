"use client"

import { useState } from "react"
import { ChartPieIcon, FunnelIcon, LayoutGridIcon, type LucideIcon } from "lucide-react"
import { Tabs, TabsList, TabsPanel, TabsTab, TabsTabIcon } from "@ui-sdk/react/tabs"
import { BarsChart, DonutChart, FunnelChart, TrendChart, type Series } from "@/components/charts"
import type { ChartColorIndex } from "@/components/dashboard/chart-colors"
import { CurrencySelect } from "@/components/dashboard/sdk"

export type BdChartData = {
  currencies: string[]
  enquiryTrend: Record<string, string | number>[]
  sourceSeries: { key: string; label: string }[]
  sourceTotals: { label: string; value: number }[]
  moneyTrend: Record<string, string | number>[]
  pipeline: { label: string; total: number; pctOfEnquiries: number | null }[]
  statusBreakdown: { status: string; enquiries: number }[]
  serviceRows: { service: string; enquiries: number; quoted: number }[]
}

type TabKey = "overview" | "pipeline" | "sources"
const TABS: { value: TabKey; label: string; icon: LucideIcon }[] = [
  { value: "overview", label: "Overview", icon: LayoutGridIcon },
  { value: "pipeline", label: "Pipeline", icon: FunnelIcon },
  { value: "sources", label: "Sources", icon: ChartPieIcon },
]

const GRID = "grid gap-4 *:min-w-0 lg:grid-cols-2"
const color = (i: number) => ((i % 5) + 1) as ChartColorIndex

export function BdCharts({ d }: { d: BdChartData }) {
  // One currency for every money chart - currencies are never combined.
  const [cur, setCur] = useState(d.currencies.includes("INR") ? "INR" : d.currencies[0])
  const sourceSeries: Series[] = d.sourceSeries.map((s, i) => ({ ...s, color: color(i) }))
  // Donut needs ≤5 slices: keep the top four and fold the rest into "Other".
  const donut =
    d.sourceTotals.length > 5
      ? [...d.sourceTotals.slice(0, 4), { label: "Other", value: d.sourceTotals.slice(4).reduce((a, x) => a + x.value, 0) }]
      : d.sourceTotals

  return (
    <section aria-labelledby="bd-analysis-title" className="flex min-w-0 flex-col gap-4">
      <h2 id="bd-analysis-title" className="sr-only">
        Analysis
      </h2>
      <Tabs defaultValue="overview" className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TabsList
            aria-label="Business development sections"
            className="grid w-full grid-cols-3 gap-1 rounded-full border border-border bg-card p-1 shadow-card sm:inline-flex sm:w-auto"
          >
            {TABS.map((t) => (
              <TabsTab
                key={t.value}
                value={t.value}
                className="inline-flex h-11 min-w-0 cursor-default sm:h-9 items-center justify-center gap-2 rounded-full px-2 text-label whitespace-nowrap text-muted-foreground transition-colors outline-none select-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 aria-selected:bg-primary aria-selected:text-primary-foreground aria-selected:hover:bg-primary sm:px-4"
              >
                <TabsTabIcon className="hidden sm:inline-flex">
                  <t.icon className="size-4" />
                </TabsTabIcon>
                {t.label}
              </TabsTab>
            ))}
          </TabsList>
          {d.currencies.length > 1 && (
            <label className="inline-flex items-center gap-2 text-label text-muted-foreground">
              Currency
              <CurrencySelect value={cur} options={d.currencies} onChange={setCur} label="Currency for money charts" />
            </label>
          )}
        </div>

        <TabsPanel value="overview" className={GRID}>
          {cur ? (
            <BarsChart
              className="lg:col-span-2"
              title="Invoiced versus collected"
              description={`Invoices by invoice date and payments by payment date, last 6 months (${cur})`}
              currency={cur}
              data={d.moneyTrend}
              series={[
                { key: `invoiced_${cur}`, label: "Invoiced", color: 4 },
                { key: `collected_${cur}`, label: "Collected", color: 1 },
              ]}
              emptyMessage={`No ${cur} invoices or payments in the last 6 months`}
            />
          ) : null}
          <TrendChart
            className="lg:col-span-2"
            title="Enquiry trend"
            description="New enquiries per month by lead source, last 6 months"
            data={d.enquiryTrend}
            series={sourceSeries}
            stacked
          />
        </TabsPanel>

        <TabsPanel value="pipeline" className={GRID}>
          <FunnelChart title="Pipeline" description="Records at each stage, all time" rows={d.pipeline} emptyMessage="No enquiries yet" />
          <BarsChart
            title="Enquiries by status"
            description="Current status of every enquiry"
            horizontal
            height={Math.max(220, d.statusBreakdown.length * 34 + 40)}
            data={d.statusBreakdown}
            xKey="status"
            series={[{ key: "enquiries", label: "Enquiries", color: 1 }]}
            emptyMessage="No enquiries yet"
          />
        </TabsPanel>

        <TabsPanel value="sources" className={GRID}>
          <DonutChart
            title="Lead source share"
            description="All enquiries by lead source"
            centerLabel="enquiries"
            data={donut.map((x, i) => ({ key: `src${i + 1}`, label: x.label, value: x.value, color: color(i) }))}
            emptyMessage="No enquiries yet"
          />
          <BarsChart
            title="Service performance"
            description="Enquiries and enquiries that received a quote, per service type"
            horizontal
            height={Math.max(220, d.serviceRows.length * 52 + 40)}
            data={d.serviceRows}
            xKey="service"
            series={[
              { key: "enquiries", label: "Enquiries", color: 1 },
              { key: "quoted", label: "Quoted", color: 2 },
            ]}
            emptyMessage="No enquiries yet"
          />
        </TabsPanel>
      </Tabs>
    </section>
  )
}
