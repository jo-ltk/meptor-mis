"use client"

import { useState } from "react"
import { BarsChart, DonutChart, FunnelChart, IncomeVsTargetChart, TrendChart } from "@/components/charts"
import { SERIES } from "@/components/dashboard/chart-colors"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { DashboardData } from "@/lib/reporting/reports"

function CurrencySelect({ value, options, onChange }: { value: string; options: string[]; onChange: (v: string) => void }) {
  if (options.length < 2) return null
  return (
    <Select value={value} onValueChange={(v) => onChange(v as string)}>
      <SelectTrigger size="sm" className="w-24 rounded-full" aria-label="Currency">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((c) => (
          <SelectItem key={c} value={c}>
            {c}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

const SOURCE_SERIES = [
  { key: "google", label: "Google", color: SERIES.google },
  { key: "meta", label: "Meta", color: SERIES.meta },
  { key: "other", label: "Other", color: SERIES.other },
]
const SOURCE_COLOR: Record<string, 1 | 2 | 4> = { google: SERIES.google, meta: SERIES.meta, other: SERIES.other }

export function DashboardCharts({ d, periodName }: { d: DashboardData; periodName?: string }) {
  const initial = d.currencies.includes(d.baseCurrency) ? d.baseCurrency : d.currencies[0]
  const [cur, setCur] = useState(initial)
  const [cur2, setCur2] = useState(initial)

  return (
    <div className="grid gap-4 *:min-w-0 lg:grid-cols-2">
      <IncomeVsTargetChart
        className="lg:col-span-2"
        title="Income versus target"
        description={`Collected income against monthly targets (${cur2}). Hatched = remaining to target. Currencies are never combined.`}
        action={<CurrencySelect value={cur2} options={d.currencies} onChange={setCur2} />}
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
      <BarsChart title="Google versus Meta" description="Enquiries per lead type and source" data={d.platformByType} xKey="type" series={SOURCE_SERIES} periodName={periodName} />
      <DonutChart
        title="Source share"
        description="All enquiries in the period by source"
        centerLabel="enquiries"
        data={d.platformTotals.map((p) => ({ key: p.platform, label: p.label, value: p.enquiries, color: SOURCE_COLOR[p.platform] ?? 4 }))}
        periodName={periodName}
      />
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
      <BarsChart
        title="Monthly income"
        description={`Collected by payment date, per income type (${cur})`}
        action={<CurrencySelect value={cur} options={d.currencies} onChange={setCur} />}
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
    </div>
  )
}
