import { Suspense } from "react"
import type { Metadata } from "next"
import { DataFreshness } from "@/components/data-freshness"
import { MethodologyDialog } from "@/components/dashboard/sdk"
import { NoDataEmpty } from "@/components/empty-state"
import {
  ComparisonBlock,
  ConsultantBlock,
  EmployerHrBlock,
  PaidAdsBlock,
  ShortfallBlock,
  parseAdsFilter,
} from "@/components/client-mis-blocks"
import { MonthlySections } from "@/components/monthly-sections"
import { PageContainer } from "@/components/page-header"
import { HeroChip, PageHero } from "@/components/page-hero"
import { PageSkeleton } from "@/components/page-skeleton"
import { ExportButtons, PeriodStepper } from "@/components/report-actions"
import { BdMISBlock } from "@/components/business-development/mis-block"
import { PlatformHeadline } from "@/components/sdk/platform"
import { SectionHeading } from "@/components/sdk/surface"
import { organisationPageData } from "@/lib/organisation-context"
import { bdPaymentsReceived, bdReport } from "@/lib/business-development/service"
import { clientProfile } from "@/lib/client-profile"
import { isModuleEnabledFor } from "@/lib/modules/access"
import { fiscalYearLabel, formatMonth, formatRangeShort, monthRange } from "@/lib/dates"
import { reportContext } from "@/lib/page-context"
import { getCurrentUser } from "@/lib/session"
import { first, type SearchParams } from "@/lib/period"
import { resolveMonth } from "@/lib/report-periods"
import { clientBlocks } from "@/lib/reporting/client"
import { loadConsultantBudgets } from "@/lib/reporting/load"
import { monthly, monthlyRanges, platformSummary } from "@/lib/reporting/reports"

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
  const bdModulePromise =
    clientProfile() === "recruitment"
      ? Promise.resolve(false)
      : getCurrentUser().then((u) => (u ? isModuleEnabledFor(u, "business-development") : false))
  const ctx = await reportContext(searchParams)
  const sel = resolveMonth(first(ctx.sp.month), ctx.today)
  const hasRecruitment = ctx.engine.leads.length > 0 || ctx.engine.income.length > 0
  const currentMonth = monthRange(sel.month)
  // The recruitment-client profile shows only Candidate / Employer / HR service leads, Paid Ads, income and consultants.
  const client = clientProfile() === "recruitment"
  // A switched-off Business Development module has no section here (its records are kept).
  const [bd, bdIncome, budgets] = await Promise.all([
    client ? Promise.resolve(null) : bdModulePromise.then((on) => (on ? bdReport(currentMonth.from, currentMonth.to) : null)),
    client
      ? Promise.resolve(null)
      : bdModulePromise.then((on) => (on ? bdPaymentsReceived(monthlyRanges(sel.month, ctx.settings.fyStartMonth)) : null)),
    client
      ? organisationPageData("consultant-budgets", ctx.user, [], () => loadConsultantBudgets())
      : Promise.resolve([] as Awaited<ReturnType<typeof loadConsultantBudgets>>),
  ])
  const rep = monthly(ctx.engine, sel.month, bdIncome)
  const summary = platformSummary(ctx.engine, rep.month, rep.previous)
  const hasBd =
    !!bd &&
    (bd.enquiries.received + bd.followUps.completed + bd.quotations.created + bd.work.started + bd.invoices.issued > 0 ||
      bd.finance.length > 0)
  const cb = client ? clientBlocks(ctx.engine, currentMonth, rep.previous, budgets) : null
  const fy = fiscalYearLabel(sel.month, ctx.settings.fyStartMonth)
  const monthName = formatMonth(sel.month)
  const adsFilter = parseAdsFilter(first(ctx.sp.ads))
  const prevName = formatMonth(rep.previous.from)
  return (
    <PageContainer>
      <PageHero
        eyebrow={`${monthName} · ${formatRangeShort(currentMonth)}`}
        title="Monthly MIS"
        subtitle={`Compared with ${prevName}`}
        chips={
          <>
            <DataFreshness imports={ctx.imports} today={ctx.today} activityDate={ctx.engine.latestActivityDate()} />
            <HeroChip label="Financial year" value={fy} />
          </>
        }
        filters={<PeriodStepper param="month" kind="month" value={sel.month.slice(0, 7)} prev={sel.prev} next={sel.next} />}
        action={
          <ExportButtons
            base={`/api/exports/monthly?month=${sel.month.slice(0, 7)}${adsFilter ? `&ads=${adsFilter}` : ""}`}
            canExport={ctx.canExport}
          />
        }
      />
      {!hasRecruitment && !hasBd ? (
        <NoDataEmpty canImport={ctx.canImport} />
      ) : (
        <>
          {hasRecruitment && (
            <>
              <section aria-labelledby="monthly-headline" className="flex flex-col gap-3">
                <SectionHeading
                  id="monthly-headline"
                  title="Leads by source this month"
                  description={`New lead enquiries and conversions by source, compared with ${prevName}`}
                >
                  <MethodologyDialog
                    description="Every figure in the Monthly MIS is computed from your imported CRM and income data for the selected month."
                    items={[
                      {
                        term: "Change",
                        definition: `${monthName} compared with ${prevName}. Rates show the change in percentage points (pp); when ${prevName} was zero the absolute change is shown.`,
                      },
                      {
                        term: "Quarter to date",
                        definition: `From the start of the financial quarter to the end of ${monthName} (${formatRangeShort(rep.qtd)}).`,
                      },
                      {
                        term: "FY to date",
                        definition: `From the start of financial year ${fy} to the end of ${monthName} (${formatRangeShort(rep.ytd)}).`,
                      },
                      {
                        term: "Snapshot figures",
                        definition:
                          "Open pipeline, outstanding payments and follow-ups use the latest imported data, so they have no quarter or year figure.",
                      },
                      {
                        term: "Converted",
                        definition:
                          "Leads that first reached their won stage in the month: candidates joined, employers at their won stage, HR services converted.",
                      },
                    ]}
                    note={rep.basis}
                  />
                </SectionHeading>
                <PlatformHeadline summary={summary} noun="month" />
              </section>

              {cb && (
                <section aria-labelledby="monthly-client" className="flex flex-col gap-3">
                  <SectionHeading
                    id="monthly-client"
                    title="Month at a glance"
                    description={`${monthName} against ${prevName}: enquiries, conversions, Google Ads vs Meta Ads, income, target shortfall and consultants`}
                  />
                  <ComparisonBlock rows={cb.comparison} currentLabel={monthName} previousLabel={prevName} />
                  <PaidAdsBlock
                    paid={cb.paid}
                    previousLabel={prevName}
                    filter={adsFilter}
                    hrefFor={(ads) => `?month=${sel.month.slice(0, 7)}${ads ? `&ads=${ads}` : ""}`}
                  />
                  <EmployerHrBlock employers={cb.employers} hr={cb.hr} />
                  <ShortfallBlock targets={cb.targets} />
                  <ConsultantBlock consultants={cb.consultants} />
                </section>
              )}

              <section aria-labelledby="monthly-detail" className="flex flex-col gap-3">
                <SectionHeading
                  id="monthly-detail"
                  title="Month in detail"
                  description="Each figure for this month, last month, the quarter and the financial year so far"
                />
                <MonthlySections rows={rep.rows} labels={{ current: monthName, previous: prevName }} />
              </section>
            </>
          )}
          {bd && <BdMISBlock report={bd} />}
        </>
      )}
    </PageContainer>
  )
}
