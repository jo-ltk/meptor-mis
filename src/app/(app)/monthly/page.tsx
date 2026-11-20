import { Suspense } from "react"
import type { Metadata } from "next"
import { InfoIcon } from "lucide-react"
import { DataFreshness } from "@/components/data-freshness"
import { NoDataEmpty } from "@/components/empty-state"
import { PageContainer } from "@/components/page-header"
import { HeroChip, PageHero } from "@/components/page-hero"
import { PageSkeleton } from "@/components/page-skeleton"
import { ExportButtons, PeriodStepper } from "@/components/report-actions"
import { PeriodTable } from "@/components/report-tables"
import { fiscalYearLabel, formatMonth, formatRangeShort, monthRange } from "@/lib/dates"
import { reportContext } from "@/lib/page-context"
import { first, type SearchParams } from "@/lib/period"
import { resolveMonth } from "@/lib/report-periods"
import { monthly } from "@/lib/reporting/reports"
import { bdReport } from "@/lib/business-development/service"
import { BdMISBlock } from "@/components/business-development/mis-block"

export const metadata: Metadata = { title: "Monthly MIS" }

type Props = { searchParams: Promise<SearchParams> }

export default function MonthlyPage(props: Props) {
  return (
    <Suspense fallback={<PageSkeleton cards={0} charts={1} />}>
      <Content {...props} />
    </Suspense>
  )
}

async function Content({ searchParams }: Props) {
  const ctx = await reportContext(searchParams)
  const sel = resolveMonth(first(ctx.sp.month), ctx.today)
  const rep = monthly(ctx.engine, sel.month)
  const hasRecruitment = ctx.engine.leads.length > 0 || ctx.engine.income.length > 0
  const currentMonth = monthRange(sel.month)
  const bd = await bdReport(currentMonth.from, currentMonth.to)
  const hasBd = bd.enquiries.received + bd.followUps.completed + bd.quotations.created + bd.work.started + bd.invoices.issued > 0 || bd.finance.length > 0
  const fy = fiscalYearLabel(sel.month, ctx.settings.fyStartMonth)
  return (
    <PageContainer>
      <PageHero
        eyebrow={`${formatMonth(sel.month)} · ${formatRangeShort(monthRange(sel.month))}`}
        title="Monthly MIS"
        chips={
          <>
            <DataFreshness imports={ctx.imports} today={ctx.today} />
            <HeroChip label="Compared with" value={formatMonth(rep.previous.from)} />
            <HeroChip label="Financial year" value={fy} />
          </>
        }
        filters={<PeriodStepper param="month" kind="month" value={sel.month.slice(0, 7)} prev={sel.prev} next={sel.next} />}
        action={<ExportButtons base={`/api/exports/monthly?month=${sel.month.slice(0, 7)}`} canExport={ctx.canExport} />}
      />
      {!hasRecruitment && !hasBd ? (
        <NoDataEmpty canImport={ctx.canImport} />
      ) : (
        <>
          {hasRecruitment && <>
          <p className="text-caption text-muted-foreground">
            <InfoIcon className="mr-1 inline size-3.5 align-text-bottom" aria-hidden />
            {formatMonth(sel.month)} compared with {formatMonth(rep.previous.from)}, with quarter-to-date ({formatRangeShort(rep.qtd)}) and {fy} year-to-date figures. {rep.basis} Snapshot rows (open
            pipeline, outstanding, follow-ups) use the latest imported data and have no quarter / year column.
          </p>
          <PeriodTable
            rows={rep.rows}
            labels={{ current: formatMonth(sel.month), previous: formatMonth(rep.previous.from), qtd: "Quarter to date", ytd: "FY to date" }}
          />
          </>}
          <BdMISBlock report={bd} />
        </>
      )}
    </PageContainer>
  )
}
