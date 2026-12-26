import { HoverLink as Link } from "@/components/hover-link"
import {
  BriefcaseBusinessIcon,
  CalendarClockIcon,
  CircleCheckIcon,
  HandshakeIcon,
  MegaphoneIcon,
  TargetIcon,
  UsersIcon,
  WalletIcon,
} from "lucide-react"
import { KpiCard } from "@/components/dashboard/kpi-card"
import { NoDataEmpty } from "@/components/empty-state"
import { DataFreshness } from "@/components/data-freshness"
import { PageContainer } from "@/components/page-header"
import { PageHero } from "@/components/page-hero"
import { PeriodFilter } from "@/components/period-filter"
import { Disclosure } from "@/components/sdk/disclosure"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { RecordAvatar } from "@/components/records/record-parts"
import { StageBadge } from "@/components/sdk/stage-badge"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatDate, formatLongDate, formatRangeShort } from "@/lib/dates"
import { INCOME_TYPE_LABEL, PLATFORM_LABEL } from "@/lib/domain"
import { formatInt, formatMoney, formatPct, pctChange } from "@/lib/format"
import type { reportContext } from "@/lib/page-context"
import { overviewTabs } from "@/lib/nav"
import { clientDashboard } from "@/lib/reporting/client"
import { platformSummary } from "@/lib/reporting/reports"
import { periodQuery } from "@/lib/period"
import { HeroGreeting } from "@/components/fun/greeting"
import { ClientEnquiryTrends, ClientFunnels, ClientIncomeChart, ClientPaidAdsChart } from "./client-dashboard-charts"
import { PeriodPulse } from "./period-pulse"

type Ctx = Awaited<ReturnType<typeof reportContext>>

const LEAD_PATH = { candidate: "/dashboard/candidates", employer: "/dashboard/employers", hr_service: "/dashboard/hr-services" } as const

/** One closed block of figures, with a link to the page they come from. Charts in it load when it is opened. */
function Section({
  title,
  description,
  href,
  linkLabel,
  children,
}: {
  title: string
  description: string
  href?: string
  linkLabel?: string
  children: React.ReactNode
}) {
  return (
    <Disclosure title={title} summary={description} lazy>
      {href && (
        <Link href={href} className="text-body-sm font-medium text-primary hover:underline">
          {linkLabel ?? "Open"}
        </Link>
      )}
      {children}
    </Disclosure>
  )
}

function Counts({ rows, empty }: { rows: { label: string; count: number }[]; empty: string }) {
  if (!rows.length) return <p className="text-body-sm text-muted-foreground">{empty}</p>
  return (
    <ul className="flex flex-wrap gap-2">
      {rows.map((r) => (
        <li key={r.label}>
          <Badge variant={r.label === "Not recorded" ? "outline" : "secondary"}>
            {r.label} · {formatInt(r.count)}
          </Badge>
        </li>
      ))}
    </ul>
  )
}

/** The recruitment-client dashboard (MEPTOR_CLIENT_PROFILE=recruitment): only Candidate / Employer / HR service leads, Paid Ads and income. */
export function ClientDashboardView({ ctx, denied }: { ctx: Ctx; denied: boolean }) {
  const d = clientDashboard(ctx.engine, ctx.range)
  const k = d.kpis
  const periodName = formatRangeShort(ctx.range)
  // Money stays per currency. The base currency leads; the others are listed beside it, never added together.
  const base = d.money.find((m) => m.currency === d.baseCurrency) ?? d.money[0]
  const withTarget = d.money.find((m) => m.currency === d.baseCurrency && m.target) ?? d.money.find((m) => m.target)
  const vs = (cur: number, prev: number) => (
    <>
      <b>
        {cur - prev > 0 ? "+" : cur - prev < 0 ? "−" : ""}
        {formatInt(Math.abs(cur - prev))}
      </b>{" "}
      vs last period
    </>
  )

  return (
    <PageContainer>
      <PageHero
        phoneBar
        eyebrow={formatLongDate(ctx.today)}
        title={<HeroGreeting name={ctx.user.name} timeZone={ctx.settings.timeZone} now={new Date()} />}
        subtitle={periodName}
        tabs={overviewTabs("/dashboard")}
        tabsLabel="Dashboard"
        chips={<DataFreshness imports={ctx.imports} today={ctx.today} activityDate={ctx.engine.latestActivityDate()} />}
        filters={<PeriodFilter preset={ctx.preset} range={ctx.range} weekStartsOn={ctx.settings.weekStartDay} />}
      />
      {denied && (
        <Alert variant="info">
          <AlertDescription>That page is not part of this MIS, or your role does not have access to it.</AlertDescription>
        </Alert>
      )}
      {!d.hasData ? (
        <NoDataEmpty canImport={ctx.canImport} />
      ) : (
        <>
          <PeriodPulse
            ctx={ctx}
            range={ctx.range}
            toDate={ctx.preset === "fytd" || ctx.preset === "last_12_months"}
            summary={platformSummary(ctx.engine, ctx.range)}
            noun="period"
          />
          <Section title="All key figures" description="Enquiries, conversions, paid ads, income, target and follow-ups">
            <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
              <KpiCard
                label="Candidate enquiries"
                icon={UsersIcon}
                href={`/dashboard/candidates?${periodQuery(ctx.preset, ctx.range)}&scope=period`}
                value={formatInt(k.cand)}
                delta={pctChange(k.cand, k.previous.cand)}
                comparison={vs(k.cand, k.previous.cand)}
              />
              <KpiCard
                label="Employer enquiries"
                icon={BriefcaseBusinessIcon}
                href={`/dashboard/employers?${periodQuery(ctx.preset, ctx.range)}&scope=period`}
                value={formatInt(k.emp)}
                delta={pctChange(k.emp, k.previous.emp)}
                comparison={vs(k.emp, k.previous.emp)}
              />
              <KpiCard
                label="HR service enquiries"
                icon={HandshakeIcon}
                href={`/dashboard/hr-services?${periodQuery(ctx.preset, ctx.range)}&scope=period`}
                value={formatInt(k.hr)}
                delta={pctChange(k.hr, k.previous.hr)}
                comparison={vs(k.hr, k.previous.hr)}
              />
              <KpiCard
                label="Total conversions"
                icon={CircleCheckIcon}
                value={formatInt(k.converted)}
                delta={pctChange(k.converted, k.previous.converted)}
                comparison={
                  <>
                    <b>{formatPct(k.total ? Math.round((1000 * k.converted) / k.total) / 10 : null)}</b> of {formatInt(k.total)} enquiries
                  </>
                }
              />
              <KpiCard
                label="Paid Ads enquiries"
                icon={MegaphoneIcon}
                value={formatInt(k.paid)}
                delta={pctChange(k.paid, k.previous.paid)}
                comparison={
                  <>
                    Google Ads <b>{formatInt(d.paid.platforms[0].enquiries)}</b> · Meta Ads{" "}
                    <b>{formatInt(d.paid.platforms[1].enquiries)}</b>
                  </>
                }
              />
              <KpiCard
                className="col-span-2 sm:col-span-1"
                label="Income generated"
                icon={WalletIcon}
                href={`/dashboard/income?${periodQuery(ctx.preset, ctx.range)}`}
                meta={base?.currency}
                value={base ? formatMoney(base.collected, base.currency) : null}
                delta={base ? pctChange(base.collected, base.previousCollected) : null}
                comparison={<>By payment date, all three income types</>}
                footer={d.money
                  .filter((m) => m !== base)
                  .slice(0, 3)
                  .map((m) => ({ label: `Collected (${m.currency})`, value: formatMoney(m.collected, m.currency) }))}
                footerInset
              />
              <KpiCard
                className="col-span-2 sm:col-span-1"
                label="Target achievement"
                icon={TargetIcon}
                meta={withTarget?.currency}
                value={withTarget ? formatPct(withTarget.achievement) : null}
                emptyText="No target set for this period. Targets are added on Income Generation."
                comparison={
                  withTarget && (
                    <>
                      <b>{formatMoney(withTarget.collected, withTarget.currency)}</b> of{" "}
                      {formatMoney(withTarget.target, withTarget.currency)}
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
              />
              <KpiCard
                className="col-span-2 sm:col-span-1"
                label="Overdue follow-ups"
                icon={CalendarClockIcon}
                href="/dashboard/follow-ups?show=overdue"
                value={formatInt(k.followUps.overdue)}
                comparison={
                  <>
                    <b>{formatInt(k.followUps.due)}</b> due in this period, all lead types
                  </>
                }
              />
            </div>
          </Section>

          <Section
            title="Lead performance"
            description="Candidates, employers and HR services, kept apart"
            href="/dashboard/candidates"
            linkLabel="Open Candidate Leads"
          >
            <ClientFunnels funnels={d.funnels} periodName={periodName} />
            <ClientEnquiryTrends byType={d.enquiryTrend} paid={d.paidTrend} periodName={periodName} />
            <div className="grid gap-4 *:min-w-0 lg:grid-cols-2">
              <Card>
                <CardHeader>
                  <CardTitle>Employer leads</CardTitle>
                  <CardDescription>
                    <Link href="/dashboard/employers" className="text-primary hover:underline">
                      Open Employer Leads
                    </Link>{" "}
                    · {formatInt(d.employers.enquiries)} enquiries · {formatInt(d.employers.positionsRequired)} positions required ·{" "}
                    {formatInt(d.employers.placements)} placements in the period
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div>
                    <p className="mb-1 text-label font-medium">Recruitment status</p>
                    <Counts rows={d.employers.recruitmentStatus} empty="No employer enquiries in this period." />
                  </div>
                  <div>
                    <p className="mb-1 text-label font-medium">Placement status</p>
                    <Counts rows={d.employers.placementStatus} empty="No employer enquiries in this period." />
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardHeader>
                  <CardTitle>HR services</CardTitle>
                  <CardDescription>
                    <Link href="/dashboard/hr-services" className="text-primary hover:underline">
                      Open HR Services
                    </Link>{" "}
                    · {formatInt(d.hr.enquiries)} enquiries · {formatInt(d.hr.converted)} converted ({formatPct(d.hr.conversionRate)}) ·{" "}
                    {formatInt(d.hr.followUpsOverdue)} follow-ups overdue
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div>
                    <p className="mb-1 text-label font-medium">Consultation</p>
                    <Counts rows={d.hr.consultation} empty="No HR service enquiries in this period." />
                  </div>
                  <div>
                    <p className="mb-1 text-label font-medium">Proposal / agreement</p>
                    <Counts rows={d.hr.proposalAgreement} empty="No HR service enquiries in this period." />
                  </div>
                </CardContent>
              </Card>
            </div>
          </Section>

          <Section title="Google Ads vs Meta Ads" description="Leads by ad platform">
            <ClientPaidAdsChart
              platforms={d.paid.platforms.map((p, i) => ({
                key: p.platform,
                label: p.label,
                value: p.enquiries,
                color: (i === 0 ? 1 : 2) as 1 | 2,
              }))}
              byType={d.paid.platforms[0].types.map((t, i) => ({
                type: t.label,
                google: d.paid.platforms[0].types[i].enquiries,
                meta: d.paid.platforms[1].types[i].enquiries,
              }))}
              periodName={periodName}
            />
            <Card>
              <CardContent className="pt-4">
                <Table stack>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Platform</TableHead>
                      <TableHead className="text-right">Enquiries</TableHead>
                      <TableHead className="text-right">Candidates</TableHead>
                      <TableHead className="text-right">Employers</TableHead>
                      <TableHead className="text-right">HR services</TableHead>
                      <TableHead className="text-right">Conversions</TableHead>
                      <TableHead className="text-right">Conversion</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {d.paid.platforms.map((p) => (
                      <TableRow key={p.platform}>
                        <TableCell className="font-medium">{p.label}</TableCell>
                        <TableCell className="text-right font-semibold">{formatInt(p.enquiries)}</TableCell>
                        {p.types.map((t) => (
                          <TableCell key={t.type} className="text-right">
                            {formatInt(t.enquiries)}
                            <span className="text-muted-foreground"> · {formatInt(t.converted)} conv.</span>
                          </TableCell>
                        ))}
                        <TableCell className="text-right">{formatInt(p.converted)}</TableCell>
                        <TableCell className="text-right font-semibold">{formatPct(p.conversionRate)}</TableCell>
                      </TableRow>
                    ))}
                    <TableRow>
                      <TableCell className="text-muted-foreground">Other sources (not paid ads)</TableCell>
                      <TableCell className="text-right">{formatInt(d.paid.otherEnquiries)}</TableCell>
                      <TableCell colSpan={5} />
                    </TableRow>
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </Section>

          <Section title="Income" description="Money received, per currency" href={`/dashboard/income?${periodQuery(ctx.preset, ctx.range)}`} linkLabel="Open Income Generation">
            {d.money.length === 0 ? (
              <p className="text-body-sm text-muted-foreground">No income or targets recorded yet.</p>
            ) : (
              d.money.map((m) => (
                <div key={m.currency} className="grid gap-4 *:min-w-0 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
                  <Card>
                    <CardHeader>
                      <CardTitle>Recruitment income ({m.currency})</CardTitle>
                      <CardDescription>Candidate and employer income</CardDescription>
                    </CardHeader>
                    <CardContent>
                      <Table stack>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Income type</TableHead>
                            <TableHead className="text-right">Collected</TableHead>
                            <TableHead className="text-right">Target</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          <TableRow>
                            <TableCell>{INCOME_TYPE_LABEL.candidate}</TableCell>
                            <TableCell className="text-right">{formatMoney(m.recruitment.candidate.collected, m.currency)}</TableCell>
                            <TableCell className="text-right">
                              {m.recruitment.candidate.target ? formatMoney(m.recruitment.candidate.target, m.currency) : "—"}
                            </TableCell>
                          </TableRow>
                          <TableRow>
                            <TableCell>{INCOME_TYPE_LABEL.employer}</TableCell>
                            <TableCell className="text-right">{formatMoney(m.recruitment.employer.collected, m.currency)}</TableCell>
                            <TableCell className="text-right">
                              {m.recruitment.employer.target ? formatMoney(m.recruitment.employer.target, m.currency) : "—"}
                            </TableCell>
                          </TableRow>
                          <TableRow className="font-semibold">
                            <TableCell>Recruitment total</TableCell>
                            <TableCell className="text-right">{formatMoney(m.recruitment.collected, m.currency)}</TableCell>
                            <TableCell className="text-right">
                              {m.recruitment.target ? formatMoney(m.recruitment.target, m.currency) : "—"}
                            </TableCell>
                          </TableRow>
                        </TableBody>
                      </Table>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardHeader>
                      <CardTitle>HR service income ({m.currency})</CardTitle>
                      <CardDescription>Income from HR service companies, kept separate from recruitment</CardDescription>
                    </CardHeader>
                    <CardContent className="flex flex-1 flex-col justify-center">
                      <p className="text-kpi-sm font-semibold tabular-nums">{formatMoney(m.hr.collected, m.currency)}</p>
                      <p className="text-body-sm text-muted-foreground">
                        {m.hr.target ? (
                          <>
                            <b>{formatPct(m.hr.target ? Math.round((1000 * m.hr.collected) / m.hr.target) / 10 : null)}</b> of the{" "}
                            {formatMoney(m.hr.target, m.currency)} target
                          </>
                        ) : (
                          "No HR service target set for this period."
                        )}
                      </p>
                    </CardContent>
                  </Card>
                </div>
              ))
            )}
            {d.money.map((m) => (
              <ClientIncomeChart key={m.currency} data={d.incomeTrend} currency={m.currency} periodName={periodName} />
            ))}
          </Section>

          <Section title="Recent enquiries" description="Newest enquiries. Click a name to open it.">
            <Card>
              <CardContent className="pt-4">
                {d.recent.length ? (
                  <Table stack>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Name</TableHead>
                        <TableHead>Type</TableHead>
                        <TableHead>Enquiry</TableHead>
                        <TableHead>Source</TableHead>
                        <TableHead>Stage</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {d.recent.map((l) => (
                        <TableRow key={l.id}>
                          <TableCell className="max-w-56 truncate font-medium">
                            <Link href={`${LEAD_PATH[l.type]}?scope=all&lead=${l.id}`} className="flex items-center gap-2 hover:underline">
                              <RecordAvatar name={l.name} size="sm" />
                              {l.name}
                            </Link>
                          </TableCell>
                          <TableCell>{l.typeLabel}</TableCell>
                          <TableCell className="whitespace-nowrap">{formatDate(l.date)}</TableCell>
                          <TableCell>
                            <Badge variant={l.platform === "other" ? "outline" : "secondary"}>
                              {l.platform === "google"
                                ? "Google Ads"
                                : l.platform === "meta"
                                  ? "Meta Ads"
                                  : (l.source ?? PLATFORM_LABEL.other)}
                            </Badge>
                          </TableCell>
                          <TableCell>
                            <StageBadge label={l.stage} />
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                ) : (
                  <p className="text-body-sm text-muted-foreground">No enquiries dated in this period.</p>
                )}
              </CardContent>
            </Card>
          </Section>
        </>
      )}
    </PageContainer>
  )
}
