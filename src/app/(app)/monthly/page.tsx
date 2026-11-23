import { Suspense } from "react"
import type { Metadata } from "next"
import { DataFreshness } from "@/components/data-freshness"
import { MethodologyDialog } from "@/components/dashboard/sdk"
import { NoDataEmpty } from "@/components/empty-state"
import { MonthlySections } from "@/components/monthly-sections"
import { PageContainer } from "@/components/page-header"
import { HeroChip, PageHero } from "@/components/page-hero"
import { PageSkeleton } from "@/components/page-skeleton"
import { ExportButtons, PeriodStepper } from "@/components/report-actions"
import { BdMISBlock } from "@/components/business-development/mis-block"
import { PlatformHeadline } from "@/components/sdk/platform"
import { SectionHeading } from "@/components/sdk/surface"
import { bdReport } from "@/lib/business-development/service"
import { fiscalYearLabel, formatMonth, formatRangeShort, monthRange } from "@/lib/dates"
import { reportContext } from "@/lib/page-context"
import { first, type SearchParams } from "@/lib/period"
import { resolveMonth } from "@/lib/report-periods"
import { monthly, platformSummary } from "@/lib/reporting/reports"

export const metadata: Metadata = { title: "Monthly MIS" }

type Props = { searchParams: Promise<SearchParams> }

export default function MonthlyPage(props: Props) {
  return (
    <Suspense fallback={<PageSkeleton cards={4} charts={1} />}>
      <Content {...props} />
    </Suspense>
  )
}

async function Content({ searchParams }: Props) {
  const ctx = await reportContext(searchParams)
  const sel = resolveMonth(first(ctx.sp.month), ctx.today)
  const rep = monthly(ctx.engine, sel.month)
  const summary = platformSummary(ctx.engine, rep.month, rep.previous)
  const hasRecruitment = ctx.engine.leads.length > 0 || ctx.engine.income.length > 0
  const currentMonth = monthRange(sel.month)
  const bd = await bdReport(currentMonth.from, currentMonth.to)
  const hasBd = bd.enquiries.received + bd.followUps.completed + bd.quotations.created + bd.work.started + bd.invoices.issued > 0 || bd.finance.length > 0
  const fy = fiscalYearLabel(sel.month, ctx.settings.fyStartMonth)
  const monthName = formatMonth(sel.month)
  const prevName = formatMonth(rep.previous.from)
  return (
    <PageContainer>
      <PageHero
        eyebrow={`${monthName} · ${formatRangeShort(currentMonth)}`}
        title="Monthly MIS"
        subtitle={`Leads, conversions and income compared with ${prevName}`}
        chips={
          <>
            <DataFreshness imports={ctx.imports} today={ctx.today} />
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
          {hasRecruitment && (
            <>
              <section aria-labelledby="monthly-headline" className="flex flex-col gap-3">
                <SectionHeading id="monthly-headline" title="Google vs Meta this month" description={`New lead enquiries and conversions by source, compared with ${prevName}`}>
                  <MethodologyDialog
                    description="Every figure in the Monthly MIS is computed from your imported CRM and income data for the selected month."
                    items={[
                      { term: "Change", definition: `${monthName} compared with ${prevName}. Rates show the change in percentage points (pp); when ${prevName} was zero the absolute change is shown.` },
                      { term: "Quarter to date", definition: `From the start of the financial quarter to the end of ${monthName} (${formatRangeShort(rep.qtd)}).` },
                      { term: "FY to date", definition: `From the start of financial year ${fy} to the end of ${monthName} (${formatRangeShort(rep.ytd)}).` },
                      { term: "Snapshot figures", definition: "Open pipeline, outstanding payments and follow-ups use the latest imported data, so they have no quarter or year figure." },
                      { term: "Converted", definition: "Leads that first reached their won stage in the month: candidates joined, employers at their won stage, HR services converted." },
                    ]}
                    note={rep.basis}
                  />
                </SectionHeading>
                <PlatformHeadline summary={summary} noun="month" />
              </section>

              <section aria-labelledby="monthly-detail" className="flex flex-col gap-3">
                <SectionHeading id="monthly-detail" title="Month in detail" description="Each figure for this month, last month, the quarter and the financial year so far" />
                <MonthlySections rows={rep.rows} labels={{ current: monthName, previous: prevName }} />
              </section>
            </>
          )}
          <BdMISBlock report={bd} />
        </>
      )}
    </PageContainer>
  )
}
