import { Fragment, Suspense } from "react"
import {
  BriefcaseBusinessIcon,
  ChartLineIcon,
  CircleCheckIcon,
  HandshakeIcon,
  InfoIcon,
  TargetIcon,
  UserCheckIcon,
  UsersIcon,
  WalletIcon,
} from "lucide-react"
import { DataFreshness } from "@/components/data-freshness"
import { KpiCard } from "@/components/dashboard/kpi-card"
import { MethodologyDialog, MetricInfo, QuickActionsMenu, type QuickActionGroup } from "@/components/dashboard/sdk"
import { LatestImports } from "@/components/dashboard/latest-imports"
import { NoDataEmpty } from "@/components/empty-state"
import { PageContainer } from "@/components/page-header"
import { PageHero } from "@/components/page-hero"
import { normaliseBranding } from "@/lib/branding/model"
import { Takeaway } from "@/components/dashboard/glance"
import { Disclosure } from "@/components/sdk/disclosure"
import { PageSkeleton } from "@/components/page-skeleton"
import { Skeleton } from "@/components/ui/skeleton"
import { PeriodFilter } from "@/components/period-filter"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { formatLongDate, formatRangeShort } from "@/lib/dates"
import { formatInt, formatMoney, formatPct, pctChange } from "@/lib/format"
import { clientProfile } from "@/lib/client-profile"
import { bdOutstanding, bdPaymentsReceived } from "@/lib/business-development/service"
import { enabledModulesFor } from "@/lib/modules/access"
import { onboardingStateFor } from "@/lib/onboarding/access"
import { redirect } from "next/navigation"
import type { ModuleId } from "@/lib/modules/registry"
import { overviewTabs, pagesForRole } from "@/lib/nav"
import { unavailableNavHrefs } from "@/lib/feature-availability"
import { canOrg } from "@/lib/organisation-permissions"
import { reportContext } from "@/lib/page-context"
import { periodQuery, type SearchParams } from "@/lib/period"
import { can, type Role } from "@/lib/permissions"
import {
  basisNote,
  dashboardCharts,
  dashboardIncomeWithBd,
  dashboardSummary,
  incomeTrendMonths,
  platformSummary,
  unpaidByCurrency,
  unpaidWhen,
} from "@/lib/reporting/reports"
import { CustomizeDashboard } from "@/components/dashboard/customize-dialog"
import { availableWidgets, normaliseDashboard, resolveDashboard, widgetById, type WidgetId } from "@/lib/dashboard/registry"
import { orgRenderContext } from "@/lib/org-render-context"
import { hasFeature, licenceAccessFor } from "@/lib/licence/enforcement"
import { resolveActiveOrganisationForRender } from "@/lib/organisation-context"
import { ClientDashboardView } from "./client-dashboard"
import { AllIncomeCard } from "./combined-income"
import { DashboardCharts } from "./dashboard-charts"
import { PeriodPulse } from "./period-pulse"
import { HeroGreeting } from "@/components/fun/greeting"
import { TargetCheer } from "@/components/fun/target-cheer"

type Props = { searchParams: Promise<SearchParams> }

export default function DashboardPage(props: Props) {
  return (
    <Suspense fallback={<PageSkeleton variant="pulse" />}>
      <Dashboard {...props} />
    </Suspense>
  )
}

/** "+12 vs previous period" with a true minus sign. */
function diffSentence(cur: number | null, prev: number | null, fmt: (n: number) => string = formatInt) {
  if (cur === null || prev === null) return null
  const d = cur - prev
  return (
    <>
      <b>
        {d > 0 ? "+" : d < 0 ? "−" : ""}
        {fmt(Math.abs(d))}
      </b>{" "}
      vs last period
    </>
  )
}

/**
 * Shortcuts for the "Go to" menu: every page of the sidebar the user may open (same filters: role, organisation
 * role, modules, environment), except this dashboard itself. Pages still check permissions on the server.
 * (The old curated subset left out Vacancies, Users, Settings, Archived records and Audit logs: docs/archive/dead-code.)
 */
function quickActions(role: Role, enabled: readonly ModuleId[], canViewOrganisation: boolean): QuickActionGroup[] {
  return pagesForRole(role, { profile: clientProfile(), enabled, unavailable: unavailableNavHrefs(), canViewOrganisation })
    .map((g) => ({
      label: g.label,
      items: g.items.filter((i) => i.href !== "/dashboard").map((i) => ({ href: i.href, title: i.title, icon: i.icon })),
    }))
    .filter((g) => g.items.length > 0)
}

/** Label + definition tooltip for a KPI card's top-right slot. */
function Info({ label, children, prefix }: { label: string; children: React.ReactNode; prefix?: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2">
      {prefix}
      <MetricInfo label={label}>{children}</MetricInfo>
    </span>
  )
}

/** Charts stream in after the hero/KPIs: yielding first lets React flush those sections before the chart maths runs. */
async function AnalysisSection({
  ctx,
  summary,
  periodName,
  withBd,
}: {
  ctx: Awaited<ReturnType<typeof reportContext>>
  summary: ReturnType<typeof dashboardSummary>
  periodName: string
  /** Business Development is on and this user may see it: its payments are part of the Income tab. */
  withBd: boolean
}) {
  await new Promise<void>((resolve) => setImmediate(resolve))
  const charts = dashboardCharts(ctx.engine, ctx.range)
  // null: could not be read. The tab then says it shows recruitment and HR services only, instead of passing that off as all income.
  const received = withBd
    ? await bdPaymentsReceived([ctx.range, ...incomeTrendMonths(ctx.range)]).catch((e: unknown) => {
        console.error("[dashboard] income charts:", e instanceof Error ? e.message : e)
        return null
      })
    : undefined
  const bd =
    received && dashboardIncomeWithBd(ctx.engine, ctx.range, charts.incomeTrend, { period: received[0], months: received.slice(1) })
  const owed = received
    ? await bdOutstanding([ctx.range.to]).then(
        ([x]) => x,
        (e: unknown) => {
          console.error("[dashboard] outstanding:", e instanceof Error ? e.message : e)
          return null
        },
      )
    : null
  const unpaid = owed && { rows: unpaidByCurrency(ctx.engine, ctx.engine.refDate(ctx.range), owed), when: unpaidWhen(ctx.engine, ctx.range) }
  return <DashboardCharts d={{ ...summary, ...charts }} bd={bd} unpaid={unpaid} periodName={periodName} />
}

async function Dashboard({ searchParams }: Props) {
  // Opens on this month: a goal and a "today" mean little over a whole financial year, which is one choice away in the period filter.
  const ctx = await reportContext(searchParams, { fallback: "this_month" })
  // Onboarding/modules/licence/prefs all ride the shared one-statement render bundle that
  // reportContext already read (org-render-context.ts): no extra transaction after the engine load,
  // which is what kept the enquiry-trend chart skeleton up. The chart data itself is computed from
  // the in-memory engine below (AnalysisSection), never a separate endpoint.
  const membershipPromise = resolveActiveOrganisationForRender(ctx.user.id, ctx.user.activeOrganisationId ?? null)
  const prefsPromise = membershipPromise.then(async (orgMembership) =>
    orgMembership && clientProfile() !== "recruitment"
      ? (await orgRenderContext(ctx.user.id, orgMembership.organisationId)).dashboardPrefs
      : null,
  )
  const [onboarding, enabled, orgMembership, licence, myPrefs] = await Promise.all([
    can(ctx.user.role, "settings:manage") ? onboardingStateFor(ctx.user) : Promise.resolve(null),
    enabledModulesFor(ctx.user),
    membershipPromise,
    licenceAccessFor(ctx.user),
    prefsPromise,
  ])
  // A new organisation's administrator finishes the guided setup first (everyone else, and every existing organisation, goes straight in).
  if (onboarding?.status === "in_progress") redirect("/dashboard/onboarding")
  if (clientProfile() === "recruitment") return <ClientDashboardView ctx={ctx} denied={ctx.sp.denied === "1"} />
  // Headline figures only; the charts are computed below, and only when the "Charts and analysis" widget is shown.
  const d = dashboardSummary(ctx.engine, ctx.range)
  const k = d.kpis
  const denied = ctx.sp.denied === "1"
  const periodName = formatRangeShort(ctx.range)
  const welcome = normaliseBranding(ctx.settings.branding).dashboard.welcomeMessage
  // Organisation modules: lead widgets of a switched-off module are left out (shared metrics, charts and income stay).
  const recruitmentOn = enabled.includes("recruitment")
  const hrOn = enabled.includes("hr-services")
  const bdOn = can(ctx.user.role, "bd:view") && enabled.includes("business-development")

  // Money is shown per currency – never combined. The base currency leads; others go to the footer.
  const base = d.money.find((m) => m.currency === d.baseCurrency) ?? d.money[0]
  const others = d.money.filter((m) => m !== base)
  const basePrev = base ? (d.moneyPrev.find((m) => m.currency === base.currency)?.collected ?? null) : null
  const withTarget = d.money.find((m) => m.currency === d.baseCurrency && m.target) ?? d.money.find((m) => m.target)

  // Dashboard arrangement: the user's own choice, else the organisation default, else the built-in layout. Widgets the user may not see
  // (module off / no permission) are dropped here on the server, so they are never rendered.
  // myPrefs: read once per read-only request (both render passes share it; request-memo.ts), started above.
  // Saves go through a server action, which never uses the memo.
  const orgConfig = normaliseDashboard(ctx.settings.dashboard)
  const resolved = resolveDashboard({ role: ctx.user.role, enabled, organisation: orgConfig, user: myPrefs })
  const orgResolved = resolveDashboard({ role: ctx.user.role, enabled, organisation: orgConfig, user: null })
  const available = availableWidgets(ctx.user.role, enabled)
  const customizeLicensed = hasFeature(licence, "dashboard-customization") && licence.writable
  /** Only what this arrangement puts first is open; everything else waits for a click. */
  const open = (id: WidgetId) => resolved.visible[0] === id
  const sections: Record<WidgetId, React.ReactNode> = {
    glance: (
      <PeriodPulse
        ctx={ctx}
        range={ctx.range}
        toDate={ctx.preset === "fytd" || ctx.preset === "last_12_months"}
        summary={platformSummary(ctx.engine, ctx.range)}
        noun="period"
        bd={
          bdOn
            ? bdPaymentsReceived([ctx.range]).then(
                ([paid]) => paid,
                () => null,
              )
            : undefined
        }
      />
    ),
    enquiries: (
      <Disclosure
        title="Enquiries"
        summary="New leads by type and how many were won"
        defaultOpen={open("enquiries")}
        badges={
          <Takeaway
            kind="growth"
            value={(recruitmentOn ? k.candidateEnquiries.value + k.employerEnquiries.value : 0) + (hrOn ? k.hrEnquiries.value : 0)}
            previous={
              (recruitmentOn ? k.candidateEnquiries.previous + k.employerEnquiries.previous : 0) + (hrOn ? k.hrEnquiries.previous : 0)
            }
          />
        }
      >
        <MethodologyDialog
          items={[
            {
              term: "Enquiries",
              definition: "Leads whose enquiry date falls in the selected period, split into candidates, employers and other HR services.",
            },
            {
              term: "Overall conversion rate",
              definition: "Leads of every type that first reached their won stage in the period, divided by all enquiries in the period.",
            },
            { term: "Candidates joined", definition: "Candidates that first reached the joined stage (or a later stage) in the period." },
            {
              term: "Employer placements",
              definition: "Employers that first reached the placement stage (or a later stage) in the period.",
            },
            {
              term: "Collected income",
              definition:
                "Payments received on recruitment and HR services income records in the period, by payment date. Business Development payments are added under All income collected. Currencies are never combined.",
            },
            {
              term: "Target achievement",
              definition: "Collected income divided by the income target for the period, per currency. Targets come from Excel imports.",
            },
            {
              term: "Comparisons",
              definition: "A whole month is compared with the month before it; other dates with the same number of days just before them.",
            },
          ]}
          note={
            <>
              {basisNote(d.basis)} Stages count in the period a lead first reached them (or a later stage).
              {d.money.length > 1 && " Income is shown per currency and never combined."}
            </>
          }
        />
        <div className="grid auto-rows-fr grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
          {recruitmentOn && (
            <KpiCard
              label="Candidate enquiries"
              icon={UsersIcon}
              href={`/dashboard/candidates?${periodQuery(ctx.preset, ctx.range)}&scope=period`}
              meta={<Info label="Candidate enquiries">Candidate leads whose enquiry date falls in the period.</Info>}
              value={formatInt(k.candidateEnquiries.value)}
              delta={pctChange(k.candidateEnquiries.value, k.candidateEnquiries.previous)}
              comparison={diffSentence(k.candidateEnquiries.value, k.candidateEnquiries.previous)}
            />
          )}
          {recruitmentOn && (
            <KpiCard
              label="Employer enquiries"
              icon={BriefcaseBusinessIcon}
              href={`/dashboard/employers?${periodQuery(ctx.preset, ctx.range)}&scope=period`}
              meta={<Info label="Employer enquiries">Employer leads whose enquiry date falls in the period.</Info>}
              value={formatInt(k.employerEnquiries.value)}
              delta={pctChange(k.employerEnquiries.value, k.employerEnquiries.previous)}
              comparison={diffSentence(k.employerEnquiries.value, k.employerEnquiries.previous)}
            />
          )}
          {hrOn && (
            <KpiCard
              label="HR service enquiries"
              icon={HandshakeIcon}
              href={`/dashboard/hr-services?${periodQuery(ctx.preset, ctx.range)}&scope=period`}
              meta={<Info label="HR service enquiries">Other HR service leads whose enquiry date falls in the period.</Info>}
              value={formatInt(k.hrEnquiries.value)}
              delta={pctChange(k.hrEnquiries.value, k.hrEnquiries.previous)}
              comparison={diffSentence(k.hrEnquiries.value, k.hrEnquiries.previous)}
            />
          )}
          <KpiCard
            label="Overall conversion rate"
            icon={ChartLineIcon}
            meta={
              <Info label="Overall conversion rate">
                Leads of every type that first reached their won stage in the period ÷ all enquiries in the period.
              </Info>
            }
            value={k.conversionRate.value === null ? null : formatPct(k.conversionRate.value)}
            delta={pctChange(k.conversionRate.value, k.conversionRate.previous)}
            comparison={
              <>
                Last period <b>{formatPct(k.conversionRate.previous)}</b>
              </>
            }
          />
        </div>
      </Disclosure>
    ),
    outcomes: (
      <Disclosure
        title="Results and income"
        summary="Joins, placements and money received"
        defaultOpen={open("outcomes")}
        badges={
          recruitmentOn ? (
            <Takeaway
              kind="outcome"
              value={k.candidatesJoined.value + k.employerPlacements.value}
              previous={k.candidatesJoined.previous + k.employerPlacements.previous}
            />
          ) : undefined
        }
      >
        <div className="grid auto-rows-fr grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
          {recruitmentOn && (
            <KpiCard
              label="Candidates joined"
              icon={UserCheckIcon}
              meta={<Info label="Candidates joined">Candidates that first reached the joined stage (or later) in the period.</Info>}
              value={formatInt(k.candidatesJoined.value)}
              delta={pctChange(k.candidatesJoined.value, k.candidatesJoined.previous)}
              comparison={diffSentence(k.candidatesJoined.value, k.candidatesJoined.previous)}
            />
          )}
          {recruitmentOn && (
            <KpiCard
              label="Employer placements"
              icon={CircleCheckIcon}
              meta={<Info label="Employer placements">Employers that first reached the placement stage (or later) in the period.</Info>}
              value={formatInt(k.employerPlacements.value)}
              delta={pctChange(k.employerPlacements.value, k.employerPlacements.previous)}
              comparison={diffSentence(k.employerPlacements.value, k.employerPlacements.previous)}
            />
          )}
          <KpiCard
            className="col-span-2 sm:col-span-1"
            label="Recruitment and HR income"
            icon={WalletIcon}
            href="/dashboard/income"
            meta={
              <Info label="Recruitment and HR income" prefix={base?.currency}>
                Payments received on recruitment and HR services income in the period, by payment date. Business Development payments are
                shown under All income collected. Other currencies are listed separately, never converted.
              </Info>
            }
            value={base ? formatMoney(base.collected, base.currency) : null}
            delta={base ? pctChange(base.collected, basePrev) : null}
            comparison={base && <>{diffSentence(base.collected, basePrev, (n) => formatMoney(n, base.currency))}</>}
            footer={
              others.length
                ? others.slice(0, 3).map((m) => ({ label: `Collected (${m.currency})`, value: formatMoney(m.collected, m.currency) }))
                : undefined
            }
            footerInset
          />
          <KpiCard
            className="col-span-2 sm:col-span-1"
            label="Target achievement"
            icon={TargetIcon}
            meta={
              <Info label="Target achievement" prefix={withTarget ? withTarget.currency : undefined}>
                Recruitment and HR services income collected ÷ the income target for the period. Targets are added through Excel imports.
              </Info>
            }
            value={withTarget ? formatPct(withTarget.achievement) : null}
            emptyText="No target yet. Add one with an Excel import."
            comparison={
              withTarget && (
                <>
                  <b>{formatMoney(withTarget.collected, withTarget.currency)}</b> of {formatMoney(withTarget.target, withTarget.currency)}
                </>
              )
            }
            target={
              withTarget?.target
                ? {
                    actual: withTarget.collected,
                    target: withTarget.target,
                    format: (n) => formatMoney(n, withTarget.currency, { compact: true }),
                  }
                : null
            }
            footer={
              d.money.filter((m) => m.target && m !== withTarget).length
                ? d.money
                    .filter((m) => m.target && m !== withTarget)
                    .slice(0, 3)
                    .map((m) => ({ label: `${m.currency} vs target`, value: formatPct(m.achievement) }))
                : undefined
            }
          />
        </div>
        {bdOn && <AllIncomeCard range={ctx.range} own={d.money} base={d.baseCurrency} />}
      </Disclosure>
    ),
    analysis: resolved.visible.includes("analysis") ? (
      <Disclosure title="Charts" summary="Trends, sources, pipeline and monthly income" lazy defaultOpen={open("analysis")}>
        <Suspense
          fallback={
            <div className="grid gap-4 lg:grid-cols-2" aria-busy="true" aria-label="Loading charts">
              <Skeleton className="h-[260px] w-full rounded-xl" />
              <Skeleton className="h-[260px] w-full rounded-xl" />
            </div>
          }
        >
          <AnalysisSection ctx={ctx} summary={d} periodName={periodName} withBd={bdOn} />
        </Suspense>
      </Disclosure>
    ) : null,
    "latest-imports": (
      <Disclosure title="Latest imports" summary="The newest saved file for each data type" defaultOpen={open("latest-imports")}>
        <LatestImports imports={ctx.imports} today={ctx.today} timeZone={ctx.settings.timeZone} canImport={ctx.canImport} />
      </Disclosure>
    ),
  }
  const [firstWidget, ...restWidgets] = resolved.visible
  const top = firstWidget === "glance"
  return (
    <PageContainer>
      <div
        className={
          "flex min-w-0 flex-1 flex-col " +
          (resolved.density === "compact"
            ? "gap-4 [&_[data-slot=card]:not([data-size=sm])]:[--card-spacing:.75rem] [&_[data-slot=card]:not([data-size=sm])]:gap-2"
            : "gap-4")
        }
      >
        <PageHero
          phoneBar
          eyebrow={formatLongDate(ctx.today)}
          title={<HeroGreeting name={ctx.user.name} timeZone={ctx.settings.timeZone} now={new Date()} />}
          subtitle={
            welcome ? (
              <>
                {welcome} <span className="opacity-70">· {periodName}</span>
              </>
            ) : (
              periodName
            )
          }
          chips={<DataFreshness imports={ctx.imports} today={ctx.today} activityDate={ctx.engine.latestActivityDate()} />}
          filters={<PeriodFilter preset={ctx.preset} range={ctx.range} weekStartsOn={ctx.settings.weekStartDay} />}
          tabs={overviewTabs("/dashboard")}
          tabsLabel="Dashboard"
        />
        {denied && (
          <Alert variant="info">
            <InfoIcon />
            <AlertDescription>Your role does not have access to that page.</AlertDescription>
          </Alert>
        )}
        {withTarget?.achievement != null && withTarget.achievement >= 100 && (
          <TargetCheer periodKey={`${ctx.range.from}_${ctx.range.to}`} currency={withTarget.currency} />
        )}
        {!d.hasData && <NoDataEmpty canImport={ctx.canImport} />}
        {d.hasData && top && sections.glance}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
          <h2 className="text-section-title">More figures</h2>
          <div className="flex flex-wrap items-center gap-2">
            {customizeLicensed && (
              <CustomizeDashboard
                widgets={available.map((w) => ({
                  id: w.id as WidgetId,
                  name: w.name,
                  description: w.description,
                  canHide: widgetById(w.id)?.canHide ?? true,
                }))}
                mine={{ layout: resolved.layout, density: resolved.density, items: resolved.items }}
                organisation={{ layout: orgResolved.layout, density: orgResolved.density, items: orgResolved.items }}
                canEditOrganisation={can(ctx.user.role, "settings:manage")}
                followsOrganisation={!myPrefs}
              />
            )}
            <QuickActionsMenu groups={quickActions(ctx.user.role, enabled, canOrg(orgMembership?.role, "org:view"))} />
          </div>
        </div>
        {d.hasData && (top ? restWidgets : resolved.visible).map((id) => <Fragment key={id}>{sections[id]}</Fragment>)}
      </div>
    </PageContainer>
  )
}
