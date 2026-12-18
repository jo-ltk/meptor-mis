"use client"

import { BarsChart, DonutChart, FunnelChart } from "@/components/charts"
import type { ChartColorIndex } from "@/components/dashboard/chart-colors"
import type { FunnelRow } from "@/lib/reporting/reports"

export function LeadModuleCharts({
  funnelRows,
  enquiries,
  trend,
  platforms,
  distribution,
  title,
  periodName,
  adsLabel = null,
}: {
  funnelRows: FunnelRow[]
  enquiries: number
  trend: Record<string, string | number>[]
  platforms: { key: string; label: string; value: number; color: ChartColorIndex }[]
  distribution: { label: string; count: number }[]
  title: string
  periodName?: string
  /** Set on the Meta Ads / Google Ads pages: one platform only, split by lead source instead of by platform. */
  adsLabel?: string | null
}) {
  return (
    <div className="grid gap-4 *:min-w-0 lg:grid-cols-2">
      <FunnelChart
        title={`${title} stage performance`}
        description={`Leads that first reached each stage (or a later one) in the period · ${enquiries} enquiries`}
        rows={funnelRows}
        periodName={periodName}
      />
      <DonutChart
        title={adsLabel ? `${adsLabel} sources` : "Google versus Meta"}
        description={adsLabel ? "Enquiries in the period by lead source" : "Enquiries in the period by source"}
        centerLabel="enquiries"
        data={platforms}
        periodName={periodName}
      />
      <BarsChart
        title="Enquiry trend"
        description={adsLabel ? "By enquiry date" : "By enquiry date and source"}
        stacked
        data={trend}
        series={
          adsLabel
            ? [{ key: "count", label: adsLabel, color: 1 }]
            : [
                { key: "google", label: "Google", color: 1 },
                { key: "meta", label: "Meta", color: 2 },
                { key: "other", label: "Other", color: 4 },
              ]
        }
        periodName={periodName}
      />
      <BarsChart
        title="Where leads are now"
        description="Current stage of every lead in the latest import (snapshot)"
        horizontal
        labels
        height={Math.max(220, distribution.length * 30 + 30)}
        data={distribution}
        xKey="label"
        series={[{ key: "count", label: "Leads", color: 1 }]}
        emptyMessage="No leads in the latest import"
      />
    </div>
  )
}
