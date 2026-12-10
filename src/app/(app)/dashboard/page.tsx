import { Suspense } from "react"
import { BriefcaseBusinessIcon, ChartLineIcon, CircleCheckIcon, HandshakeIcon, InfoIcon, TargetIcon, UserCheckIcon, UsersIcon, WalletIcon } from "lucide-react"
import { DataFreshness } from "@/components/data-freshness"
import { GlassStage } from "@/components/dashboard/glass-surface"
import { KpiCard } from "@/components/dashboard/kpi-card"
import { MethodologyDialog, MetricInfo, QuickActionsMenu, type QuickActionGroup } from "@/components/dashboard/sdk"
import { LatestImports } from "@/components/dashboard/latest-imports"
import { NoDataEmpty } from "@/components/empty-state"
import { PageContainer } from "@/components/page-header"
import { PageHero } from "@/components/page-hero"
import { DashboardGlance, Takeaway } from "@/components/dashboard/glance"
import { PageSkeleton } from "@/components/page-skeleton"
import { PeriodFilter } from "@/components/period-filter"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { formatLongDate, formatRangeShort } from "@/lib/dates"
import { formatInt, formatMoney, formatPct, pctChange } from "@/lib/format"
import { clientProfile } from "@/lib/client-profile"
import { navFor } from "@/lib/nav"
import { reportContext } from "@/lib/page-context"
import type { SearchParams } from "@/lib/period"
import { can, type Role } from "@/lib/permissions"
import { basisNote, dashboard } from "@/lib/reporting/reports"
import { ClientDashboardView } from "./client-dashboard"
import { DashboardCharts } from "./dashboard-charts"

type Props = { searchParams: Promise<SearchParams> }

export default function DashboardPage(props: Props) {
  return (
    <Suspense fallback={<PageSkeleton cards={8} charts={4} />}>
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
      vs previous period
    </>
  )
}

const QUICK_LINKS = new Set(["/dashboard/weekly", "/dashboard/monthly", "/dashboard/candidates", "/dashboard/employers", "/dashboard/hr-services", "/dashboard/income", "/dashboard/meta-ads", "/dashboard/google-ads", "/dashboard/imports", "/dashboard/imports/history", "/dashboard/reports", "/dashboard/business-development"])

/** Shortcuts for the hero menu, filtered exactly like the sidebar (pages still check permissions on the server). */
function quickActions(role: Role): QuickActionGroup[] {
  return navFor(clientProfile()).map((g) => ({
    label: g.label,
    items: g.items
      .filter((i) => QUICK_LINKS.has(i.href) && can(role, i.permission) && !i.hideFor?.includes(role))
      .map((i) => ({ href: i.href, title: i.title, icon: i.icon })),
  })).filter((g) => g.items.length > 0)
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

function SectionHeading({ id, title, description, badge, children }: { id: string; title: string; description: string; badge?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id={id} className="text-section-title text-foreground">
            {title}
          </h2>
          {badge}
        </div>
        <p className="text-body-sm text-muted-foreground">{description}</p>
      </div>
      {children}
    </div>
  )
}

async function Dashboard({ searchParams }: Props) {
  const ctx = await reportContext(searchParams)
  if (clientProfile() === "recruitment") return <ClientDashboardView ctx={ctx} denied={ctx.sp.denied === "1"} />
  const d = dashboard(ctx.engine, ctx.range)
  const k = d.kpis
  const denied = ctx.sp.denied === "1"
  const periodName = formatRangeShort(ctx.range)

  // Money is shown per currency – never combined. The base currency leads; others go to the footer.
  const base = d.money.find((m) => m.currency === d.baseCurrency) ?? d.money[0]
  const others = d.money.filter((m) => m !== base)
  const basePrev = base ? (d.moneyPrev.find((m) => m.currency === base.currency)?.collected ?? null) : null
  const withTarget = d.money.find((m) => m.currency === d.baseCurrency && m.target) ?? d.money.find((m) => m.target)

  return (
    <PageContainer>
      <GlassStage className="gap-6">
      <PageHero
        eyebrow={formatLongDate(ctx.today)}
        title="Dashboard"
        subtitle={periodName}
        chips={<DataFreshness imports={ctx.imports} today={ctx.today} />}
        filters={<PeriodFilter preset={ctx.preset} range={ctx.range} weekStartsOn={ctx.settings.weekStartDay} />}
        action={<QuickActionsMenu groups={quickActions(ctx.user.role)} />}
      />
      {denied && (
        <Alert variant="info">
          <InfoIcon />
          <AlertDescription>Your role does not have access to that page.</AlertDescription>
        </Alert>
      )}
      {!d.hasData ? (
        <NoDataEmpty canImport={ctx.canImport} />
      ) : (
        <>
          <DashboardGlance d={d} />
          <section aria-labelledby="kpi-pipeline" className="flex flex-col gap-3">
            <SectionHeading
              id="kpi-pipeline"
              title="Enquiries and conversion"
              description="New leads by enquiry date, compared with the previous period of equal length"
              badge={
                <Takeaway
                  kind="growth"
                  value={k.candidateEnquiries.value + k.employerEnquiries.value + k.hrEnquiries.value}
                  previous={k.candidateEnquiries.previous + k.employerEnquiries.previous + k.hrEnquiries.previous}
                />
              }
            >
              <MethodologyDialog
                items={[
                  { term: "Enquiries", definition: "Leads whose enquiry date falls in the selected period, split into candidates, employers and other HR services." },
                  { term: "Overall conversion rate", definition: "Leads of every type that first reached their won stage in the period, divided by all enquiries in the period." },
                  { term: "Candidates joined", definition: "Candidates that first reached the joined stage (or a later stage) in the period." },
                  { term: "Employer placements", definition: "Employers that first reached the placement stage (or a later stage) in the period." },
                  { term: "Collected income", definition: "Payments received in the period, by payment date. Each currency is reported separately and never combined." },
                  { term: "Target achievement", definition: "Collected income divided by the income target for the period, per currency. Targets come from Excel imports." },
                  { term: "Comparisons", definition: "Changes compare the selected period with the period of equal length immediately before it." },
                ]}
                note={
                  <>
                    {basisNote(d.basis)} Stages count in the period a lead first reached them (or a later stage).
                    {d.money.length > 1 && " Income is shown per currency and never combined."}
                  </>
                }
              />
            </SectionHeading>
            <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
              <KpiCard
                label="Candidate enquiries"
                icon={UsersIcon}
                href="/dashboard/candidates"
                meta={<Info label="Candidate enquiries">Candidate leads whose enquiry date falls in the period.</Info>}
                value={formatInt(k.candidateEnquiries.value)}
                delta={pctChange(k.candidateEnquiries.value, k.candidateEnquiries.previous)}
                comparison={diffSentence(k.candidateEnquiries.value, k.candidateEnquiries.previous)}
              />
              <KpiCard
                label="Employer enquiries"
                icon={BriefcaseBusinessIcon}
                href="/dashboard/employers"
                meta={<Info label="Employer enquiries">Employer leads whose enquiry date falls in the period.</Info>}
                value={formatInt(k.employerEnquiries.value)}
                delta={pctChange(k.employerEnquiries.value, k.employerEnquiries.previous)}
                comparison={diffSentence(k.employerEnquiries.value, k.employerEnquiries.previous)}
              />
              <KpiCard
                label="HR service enquiries"
                icon={HandshakeIcon}
                href="/dashboard/hr-services"
                meta={<Info label="HR service enquiries">Other HR service leads whose enquiry date falls in the period.</Info>}
                value={formatInt(k.hrEnquiries.value)}
                delta={pctChange(k.hrEnquiries.value, k.hrEnquiries.previous)}
                comparison={diffSentence(k.hrEnquiries.value, k.hrEnquiries.previous)}
              />
              <KpiCard
                label="Overall conversion rate"
                icon={ChartLineIcon}
                meta={<Info label="Overall conversion rate">Leads of every type that first reached their won stage in the period ÷ all enquiries in the period.</Info>}
                value={k.conversionRate.value === null ? null : formatPct(k.conversionRate.value)}
                delta={pctChange(k.conversionRate.value, k.conversionRate.previous)}
                comparison={
                  <>
                    Previous period <b>{formatPct(k.conversionRate.previous)}</b> · won ÷ enquiries
                  </>
                }
              />
            </div>
          </section>

          <section aria-labelledby="kpi-outcomes" className="flex flex-col gap-3">
            <SectionHeading
              id="kpi-outcomes"
              title="Outcomes and income"
              description="Joins, placements and money collected by payment date"
              badge={<Takeaway kind="outcome" value={k.candidatesJoined.value + k.employerPlacements.value} previous={k.candidatesJoined.previous + k.employerPlacements.previous} />}
            />
            <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
              <KpiCard
                label="Candidates joined"
                icon={UserCheckIcon}
                meta={<Info label="Candidates joined">Candidates that first reached the joined stage (or later) in the period.</Info>}
                value={formatInt(k.candidatesJoined.value)}
                delta={pctChange(k.candidatesJoined.value, k.candidatesJoined.previous)}
                comparison={diffSentence(k.candidatesJoined.value, k.candidatesJoined.previous)}
              />
              <KpiCard
                label="Employer placements"
                icon={CircleCheckIcon}
                meta={<Info label="Employer placements">Employers that first reached the placement stage (or later) in the period.</Info>}
                value={formatInt(k.employerPlacements.value)}
                delta={pctChange(k.employerPlacements.value, k.employerPlacements.previous)}
                comparison={diffSentence(k.employerPlacements.value, k.employerPlacements.previous)}
              />
              <KpiCard
                className="col-span-2 sm:col-span-1"
                label="Collected income"
                icon={WalletIcon}
                href="/dashboard/income"
                meta={
                  <Info label="Collected income" prefix={base?.currency}>
                    Payments received in the period, by payment date. Other currencies are listed separately, never converted.
                  </Info>
                }
                value={base ? formatMoney(base.collected, base.currency) : null}
                delta={base ? pctChange(base.collected, basePrev) : null}
                comparison={
                  base && (
                    <>
                      {diffSentence(base.collected, basePrev, (n) => formatMoney(n, base.currency))} · by payment date
                    </>
                  )
                }
                footer={others.length ? others.slice(0, 3).map((m) => ({ label: `Collected (${m.currency})`, value: formatMoney(m.collected, m.currency) })) : undefined}
                footerInset
              />
              <KpiCard
                className="col-span-2 sm:col-span-1"
                label="Target achievement"
                icon={TargetIcon}
                meta={
                  <Info label="Target achievement" prefix={withTarget ? withTarget.currency : undefined}>
                    Collected income ÷ the income target for the period. Targets are added through Excel imports.
                  </Info>
                }
                value={withTarget ? formatPct(withTarget.achievement) : null}
                emptyText="No target set for this period. Add targets through Excel imports."
                comparison={
                  withTarget && (
                    <>
                      <b>{formatMoney(withTarget.collected, withTarget.currency)}</b> of {formatMoney(withTarget.target, withTarget.currency)}
                    </>
                  )
                }
                target={withTarget?.target ? { actual: withTarget.collected, target: withTarget.target, format: (n) => formatMoney(n, withTarget.currency, { compact: true }) } : null}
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
          </section>
          <DashboardCharts d={d} periodName={periodName} />
          <LatestImports imports={ctx.imports} today={ctx.today} timeZone={ctx.settings.timeZone} canImport={ctx.canImport} />
        </>
      )}
      </GlassStage>
    </PageContainer>
  )
}
