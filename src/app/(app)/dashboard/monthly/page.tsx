import { Suspense } from "react"
import type { Metadata } from "next"
import { unstable_rethrow } from "next/navigation"
import { serverEnv } from "@/config/server"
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
import { Disclosure } from "@/components/sdk/disclosure"
import { Notice } from "@/components/sdk/surface"
import { organisationPageData } from "@/lib/organisation-context"
import { bdOverview, bdReport } from "@/lib/business-development/service"
import { clientProfile } from "@/lib/client-profile"
import { safeErrorFacts } from "@/lib/db-errors"
import { isModuleEnabledFor } from "@/lib/modules/access"
import { fiscalYearLabel, formatMonth, formatRangeShort, monthRange } from "@/lib/dates"
import { overviewTabs } from "@/lib/nav"
import { reportContext } from "@/lib/page-context"
import { getCurrentUser, PermissionError } from "@/lib/session"
import { first, type SearchParams } from "@/lib/period"
import { resolveMonth } from "@/lib/report-periods"
import { clientBlocks } from "@/lib/reporting/client"
import { loadConsultantBudgets } from "@/lib/reporting/load"
import { monthly, monthlyOwedDates, monthlyRanges, platformSummary } from "@/lib/reporting/reports"
import { PeriodPulse } from "../period-pulse"

export const metadata: Metadata = { title: "Monthly MIS" }

type Props = { searchParams: Promise<SearchParams> }

export default function MonthlyPage(props: Props) {
  return (
    <Suspense fallback={<PageSkeleton variant="pulse" />}>
      <Content {...props} />
    </Suspense>
  )
}

/** Business Development could not be read: the rest of the report is still shown, with a note. "Not allowed" and "signed out" stay errors. */
function bdNotRead(e: unknown): null {
  unstable_rethrow(e)
  if (e instanceof PermissionError) throw e
  console.error("[monthly] business development:", safeErrorFacts(e))
  return null
}

async function Content({ searchParams }: Props) {
  const bdModulePromise =
    clientProfile(serverEnv) === "recruitment"
      ? Promise.resolve(false)
      : getCurrentUser().then((u) => (u ? isModuleEnabledFor(u, "business-development") : false))
  const ctx = await reportContext(searchParams)
  const sel = resolveMonth(first(ctx.sp.month), ctx.today)
  const hasRecruitment = ctx.engine.leads.length > 0 || ctx.engine.income.length > 0
  const currentMonth = monthRange(sel.month)
  // The recruitment-client profile shows only Candidate / Employer / HR service leads, Paid Ads, income and consultants.
  const client = clientProfile(serverEnv) === "recruitment"
  // A switched-off Business Development module has no section here (its records are kept).
  const [bdOn, bd, overview, budgets] = await Promise.all([
    bdModulePromise,
    client ? Promise.resolve(null) : bdModulePromise.then((on) => (on ? bdReport(currentMonth.from, currentMonth.to).catch(bdNotRead) : null)),
    client
      ? Promise.resolve(null)
      : bdModulePromise.then((on) =>
          on ? bdOverview(monthlyRanges(sel.month, ctx.settings.fyStartMonth), [null, ...monthlyOwedDates(sel.month)]) : null,
        ),
    client
      ? organisationPageData("consultant-budgets", ctx.user, [], () => loadConsultantBudgets())
      : Promise.resolve([] as Awaited<ReturnType<typeof loadConsultantBudgets>>),
  ])
  const bdMissing = bdOn && (!bd || !overview) // said on the page: never pass off part of the money as all of it
  const rep = monthly(ctx.engine, sel.month, overview?.received, overview?.owed.slice(1))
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
        phoneBar
        eyebrow={`${monthName} · ${formatRangeShort(currentMonth)}`}
        title="Monthly MIS"
        tabs={overviewTabs("/dashboard/monthly")}
        tabsLabel="Dashboard"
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
      {bdMissing && (
        <Notice tone="warning">
          Business Development could not be loaded, so its figures are missing here. Reload the page to try again.
        </Notice>
      )}
      {!hasRecruitment && !hasBd ? (
        bdMissing ? null : <NoDataEmpty canImport={ctx.canImport} />
      ) : (
        <>
          {/* Also when only Business Development money came in: it is part of Money received and the goal. */}
          <PeriodPulse
            ctx={ctx}
            range={currentMonth}
            summary={summary}
            noun="month"
            withBd={bdOn}
            overview={bdOn ? Promise.resolve(overview) : undefined}
          />
          {hasRecruitment && (
            <>
              <Disclosure title="Leads by source" summary={`Google, Meta and other sources, compared with ${prevName}`}>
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
                <PlatformHeadline summary={summary} noun="month" />
              </Disclosure>

              {cb && (
                <Disclosure
                  title="Month at a glance"
                  summary={`${monthName} against ${prevName}: enquiries, conversions, Google Ads vs Meta Ads, income, target shortfall and consultants`}
                  defaultOpen={!!adsFilter}
                >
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
                </Disclosure>
              )}

              <Disclosure
                title="Month in detail"
                summary="Each figure for this month, last month, the quarter and the financial year so far"
              >
                <MonthlySections rows={rep.rows} labels={{ current: monthName, previous: prevName }} />
              </Disclosure>
            </>
          )}
          {bd && <BdMISBlock report={bd} />}
        </>
      )}
    </PageContainer>
  )
}
