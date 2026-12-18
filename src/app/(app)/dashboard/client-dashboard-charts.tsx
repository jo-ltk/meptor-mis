"use client"

import { BarsChart, DonutChart, FunnelChart, IncomeVsTargetChart, TrendChart } from "@/components/charts"
import { SERIES } from "@/components/dashboard/chart-colors"
import type { FunnelRow } from "@/lib/reporting/reports"

type Funnels = {
  candidate: { rows: FunnelRow[]; enquiries: { total: number } }
  employer: { rows: FunnelRow[]; enquiries: { total: number } }
  hr_service: { rows: FunnelRow[]; enquiries: { total: number } }
}

/** Stage funnels of the three lead types. Each funnel is a separate card so the three businesses are never mixed. */
export function ClientFunnels({ funnels, periodName }: { funnels: Funnels; periodName: string }) {
  const card = (key: keyof Funnels, title: string) => (
    <FunnelChart
      key={key}
      title={title}
      description={`Leads that first reached each stage in the period · ${funnels[key].enquiries.total} enquiries`}
      rows={funnels[key].rows}
      periodName={periodName}
    />
  )
  return (
    <div id="client-funnels" className="grid gap-4 *:min-w-0 lg:grid-cols-3">
      {card("candidate", "Candidate leads performance")}
      {card("employer", "Employer leads performance")}
      {card("hr_service", "HR services performance")}
    </div>
  )
}

export function ClientPaidAdsChart({
  platforms,
  byType,
  periodName,
}: {
  platforms: { key: string; label: string; value: number; color: 1 | 2 }[]
  byType: { type: string; google: number; meta: number }[]
  periodName: string
}) {
  return (
    <div className="grid gap-4 *:min-w-0 lg:grid-cols-2">
      <DonutChart
        title="Google Ads versus Meta Ads"
        description="Paid Ads enquiries in the period"
        centerLabel="paid enquiries"
        data={platforms}
        periodName={periodName}
      />
      <BarsChart
        title="Paid Ads enquiries by lead type"
        description="Google Ads and Meta Ads use the same candidate, employer and HR service leads"
        data={byType}
        xKey="type"
        series={[
          { key: "google", label: "Google Ads", color: 1 },
          { key: "meta", label: "Meta Ads", color: 2 },
        ]}
        periodName={periodName}
      />
    </div>
  )
}

export function ClientIncomeChart({
  data,
  currency,
  periodName,
}: {
  data: Record<string, string | number>[]
  currency: string
  periodName: string
}) {
  return (
    <IncomeVsTargetChart
      title={`Income vs target (${currency})`}
      description="Collected by payment date against the monthly target"
      data={data}
      currency={currency}
      periodName={periodName}
    />
  )
}

/** Enquiries over time: by lead type, and Google Ads against Meta Ads. */
export function ClientEnquiryTrends({
  byType,
  paid,
  periodName,
}: {
  byType: Record<string, string | number>[]
  paid: Record<string, string | number>[]
  periodName: string
}) {
  return (
    <div className="grid gap-4 *:min-w-0 lg:grid-cols-2">
      <TrendChart
        title="Enquiry trend by lead type"
        description="Candidate, employer and HR service enquiries per period"
        kind="line"
        data={byType}
        series={[
          { key: "candidate", label: "Candidates", color: 1 },
          { key: "employer", label: "Employers", color: 2 },
          { key: "hr_service", label: "HR services", color: 4 },
        ]}
        periodName={periodName}
      />
      <TrendChart
        title="Google Ads vs Meta Ads trend"
        description="Paid Ads enquiries per period"
        data={paid}
        series={[
          { key: "google", label: "Google Ads", color: SERIES.google },
          { key: "meta", label: "Meta Ads", color: SERIES.meta },
        ]}
        stacked
        periodName={periodName}
      />
    </div>
  )
}
