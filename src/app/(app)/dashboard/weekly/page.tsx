import { Suspense } from "react"
import type { Metadata } from "next"
import Link from "next/link"
import { CircleCheckIcon, UsersIcon } from "lucide-react"
import { DataFreshness } from "@/components/data-freshness"
import { MethodologyDialog } from "@/components/dashboard/sdk"
import { EmptyState, NoDataEmpty } from "@/components/empty-state"
import { PageContainer } from "@/components/page-header"
import { PageHero } from "@/components/page-hero"
import { PageSkeleton } from "@/components/page-skeleton"
import { ExportButtons, PeriodStepper } from "@/components/report-actions"
import { BdMISBlock } from "@/components/business-development/mis-block"
import { ComparisonBlock, EmployerHrBlock, PaidAdsBlock, parseAdsFilter } from "@/components/client-mis-blocks"
import { Badge } from "@/components/ui/badge"
import { StageBadge } from "@/components/sdk/stage-badge"
import { TypeBadge } from "@/components/sdk/type-badge"
import { Disclosure } from "@/components/sdk/disclosure"
import { PlatformHeadline, PlatformLabel, PlatformSectionTable } from "@/components/sdk/platform"
import { Notice, Panel, SectionHeading } from "@/components/sdk/surface"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { cn } from "@/lib/utils"
import { bdReport } from "@/lib/business-development/service"
import { clientProfile } from "@/lib/client-profile"
import { isModuleEnabledFor } from "@/lib/modules/access"
import { addDays, formatDate, formatRangeShort, isoWeekNumber } from "@/lib/dates"
import { formatInt, formatPct } from "@/lib/format"
import { reportContext } from "@/lib/page-context"
import { getCurrentUser } from "@/lib/session"
import { first, type SearchParams } from "@/lib/period"
import { can } from "@/lib/permissions"
import { resolveWeek } from "@/lib/report-periods"
import { clientBlocks } from "@/lib/reporting/client"
import { basisNote, platformSummary, previousRange, weekly, type ReportSection } from "@/lib/reporting/reports"

export const metadata: Metadata = { title: "Weekly MIS" }

type Props = { searchParams: Promise<SearchParams> }

const WEEKDAY = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]

/** Plain-language titles; the Weekly Update Sheet code stays as a small tag. */
const SECTION_TITLE: Record<string, string> = {
  candidate: "Candidate leads",
  employer: "Employer leads",
  hr_service: "HR service leads",
  performance: "Conversions by source",
  followups: "Follow-ups",
  income: "Income",
}

/** "Other" above this share of enquiries suggests lead sources that should be mapped to Google or Meta. */
const OTHER_SHARE_WARNING = 20

export default function WeeklyPage(props: Props) {
  return (
    <Suspense fallback={<PageSkeleton cards={4} charts={2} />}>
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
  const w = resolveWeek(first(ctx.sp.week), ctx.today, ctx.settings.weekStartDay)
  const summary = platformSummary(ctx.engine, w.range, previousRange(w.range), "same-week")
  const hasRecruitment = ctx.engine.leads.length > 0 || ctx.engine.income.length > 0
  // The recruitment-client profile shows only Candidate / Employer / HR service leads, Paid Ads and income: no Business Development.
  const client = clientProfile() === "recruitment"
  // A switched-off Business Development module has no section here (its records are kept).
  const bd = client || !(await bdModulePromise) ? null : await bdReport(w.range.from, w.range.to)
  const rep = weekly(ctx.engine, w.range, bd ? bd.finance.map((x) => ({ currency: x.currency, minor: x.paymentsReceivedMinor })) : null)
  const hasBd =
    !!bd &&
    (bd.enquiries.received + bd.followUps.completed + bd.quotations.created + bd.work.started + bd.invoices.issued > 0 ||
      bd.finance.length > 0)
  const prevWeek = previousRange(w.range)
  const adsFilter = parseAdsFilter(first(ctx.sp.ads))
  const cb = client ? clientBlocks(ctx.engine, w.range, prevWeek, [], "same-week") : null
  const thisWeek = `Week ${isoWeekNumber(addDays(w.range.from, 3))}`
  const lastWeek = `Week ${isoWeekNumber(addDays(prevWeek.from, 3))}`
  const section = (id: string) => rep.sections.find((s) => s.id === id)
  const sections = (ids: string[]) => ids.map(section).filter((s): s is ReportSection => !!s)
  // Left: the two long stage tables. Right: employer plus the short tables, which together are about as tall.
  const leftSections = sections(["candidate", "hr_service"])
  const rightSections = sections(["employer", "performance", "followups", "income"])
  const overdue = summary.platforms.filter((p) => p.overdueFollowUps > 0)
  const otherHigh = summary.otherShare !== null && summary.otherShare >= OTHER_SHARE_WARNING
  const attention = rep.stale || overdue.length > 0 || otherHigh

  return (
    <PageContainer>
      <PageHero
        eyebrow={`Week ${isoWeekNumber(addDays(w.range.from, 3))} · ${formatRangeShort(w.range)}`}
        title="Weekly MIS"
        subtitle={client ? "Candidate, employer and HR service leads, Google Ads and Meta Ads" : "Leads by source this week"}
        chips={<DataFreshness imports={ctx.imports} today={ctx.today} activityDate={ctx.engine.latestActivityDate()} />}
        filters={<PeriodStepper param="week" kind="date" value={w.range.from} prev={w.prev} next={w.next} />}
        action={
          <ExportButtons
            base={`/api/exports/weekly?week=${w.range.from}${adsFilter ? `&ads=${adsFilter}` : ""}`}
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
              <section aria-labelledby="weekly-headline" className="flex flex-col gap-3">
                <SectionHeading
                  id="weekly-headline"
                  title="Leads by source this week"
                  description="New lead enquiries and conversions by source, compared with last week"
                >
                  <MethodologyDialog
                    description="Every figure in the Weekly MIS is computed from your imported CRM and income data for the selected week."
                    items={[
                      {
                        term: "Google, Meta and Other",
                        definition:
                          "Each lead's source is mapped to Google, Meta or Other in Settings → Lead sources. Other covers every source not mapped to Google or Meta.",
                      },
                      {
                        term: "Enquiries",
                        definition: "Leads whose enquiry date falls in the week (candidates, employers and HR services together).",
                      },
                      {
                        term: "Converted",
                        definition:
                          "Leads that first reached their won stage in the week: candidates joined, employers at their won stage, HR services converted.",
                      },
                      { term: "Conversion rate", definition:
                          "Of the enquiries received in the week, the share that also converted in that week. Leads that enquired earlier count under Converted, not in this rate." },
                      {
                        term: "Overdue follow-ups",
                        definition: "Open leads whose next follow-up date had passed at the end of the week (latest imported data).",
                      },
                    ]}
                    note={
                      <>
                        Weeks start on {WEEKDAY[ctx.settings.weekStartDay]}; dates use the {ctx.settings.timeZone} time zone.{" "}
                        {basisNote(ctx.engine.dataBasis(w.range))} Each stage counts once, in the week a lead first reached it (or a later
                        stage); income uses payment date and currencies are never mixed.
                      </>
                    }
                  />
                </SectionHeading>
                <PlatformHeadline summary={summary} noun="week" />
              </section>

              {cb && (
                <section aria-labelledby="weekly-client" className="flex flex-col gap-3">
                  <SectionHeading
                    id="weekly-client"
                    title="Week at a glance"
                    description={`${thisWeek} against ${lastWeek}, Google Ads and Meta Ads, and follow-up performance. Conversion rates count only enquiries that converted in the week they arrived.`}
                  />
                  <ComparisonBlock rows={cb.comparison} currentLabel={thisWeek} previousLabel={lastWeek} />
                  <PaidAdsBlock
                    paid={cb.paid}
                    previousLabel={lastWeek}
                    filter={adsFilter}
                    hrefFor={(ads) => `?week=${w.range.from}${ads ? `&ads=${ads}` : ""}`}
                  />
                  <EmployerHrBlock employers={cb.employers} hr={cb.hr} />
                </section>
              )}

              <section aria-labelledby="weekly-attention" className="flex flex-col gap-3">
                <SectionHeading id="weekly-attention" title="Needs attention" />
                {attention ? (
                  <div className="grid gap-2">
                    {rep.stale && (
                      <Notice tone="warning">
                        <strong>Data is current only as of {formatDate(rep.dataAsOf)}</strong>
                        {rep.lastImportDate && rep.lastImportDate !== rep.dataAsOf
                          ? ` (latest import ${formatDate(rep.lastImportDate)})`
                          : ""}
                        , before the end of this week. Upload a newer export so stage changes for the whole week are included.
                      </Notice>
                    )}
                    {overdue.length > 0 && (
                      <Notice tone="destructive">
                        <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
                          <strong>
                            {formatInt(summary.total.overdueFollowUps)} overdue follow-up{summary.total.overdueFollowUps === 1 ? "" : "s"}
                          </strong>
                          {overdue.map((p) => (
                            <span key={p.platform} className="inline-flex items-center gap-1.5">
                              <PlatformLabel platform={p.platform} label={p.label} className="text-current" />
                              {formatInt(p.overdueFollowUps)}
                            </span>
                          ))}
                          <Link href={client ? "/dashboard/follow-ups" : "/dashboard/candidates"} className="underline underline-offset-4">
                            {client ? "Open the follow-up list" : "Open the lead lists"}
                          </Link>
                        </span>
                      </Notice>
                    )}
                    {otherHigh && (
                      <Notice tone="info">
                        <strong>
                          {formatPct(summary.otherShare)} of this week&apos;s enquiries are from sources not mapped to Google or Meta.
                        </strong>{" "}
                        {can(ctx.user.role, "settings:manage") ? (
                          <>
                            Check the source mapping in{" "}
                            <Link href="/dashboard/admin/settings" className="underline underline-offset-4">
                              Settings (Sources tab)
                            </Link>
                            .
                          </>
                        ) : (
                          "An administrator can map them in Settings → Lead sources."
                        )}
                      </Notice>
                    )}
                  </div>
                ) : (
                  <Notice icon={CircleCheckIcon}>
                    Nothing needs attention: data is up to date, no follow-ups are overdue and almost every lead is attributed to Google or
                    Meta.
                  </Notice>
                )}
              </section>

              <section aria-labelledby="weekly-leads" className="flex flex-col gap-3">
                <SectionHeading
                  id="weekly-leads"
                  title="Leads by source"
                  description="Every stage split into Google, Meta and Other, with follow-ups and income – the rows of the Weekly Update Sheet"
                />
                {/* Two stacked columns (the long tables on the left, the shorter ones on the right) so no card leaves a blank gap;
                    the last card of each column stretches so both columns end on the same line. */}
                <div className="grid gap-4 *:min-w-0 lg:grid-cols-2">
                  {[leftSections, rightSections].map((col, i) => (
                    <div key={i} className="flex flex-col gap-4 *:last:flex-1">
                      {col.map((s) => (
                        <PlatformSectionTable key={s.id} section={s} title={SECTION_TITLE[s.id]} />
                      ))}
                    </div>
                  ))}
                </div>
              </section>

              <Disclosure
                id="lead-details"
                title="Lead details"
                summary={`${formatInt(rep.hrDetails.length)} HR service enquiries · ${formatInt(rep.nonConversion.reduce((a, r) => a + r.count, 0))} leads lost · ${formatInt(rep.people.length)} people in team performance`}
              >
                <div className="grid gap-4 *:min-w-0 xl:grid-cols-2">
                  <Panel title="HR service enquiries received" code="C2" description="Employer, location, service and current status">
                    {rep.hrDetails.length ? (
                      <>
                        <ul className="-my-1 divide-y divide-border sm:hidden" aria-label="HR service enquiries received">
                          {rep.hrDetails.map((h, i) => (
                            <li key={i} className="py-3">
                              <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0">
                                  <p className="text-label font-medium text-foreground">{h.name}</p>
                                  {h.location && <p className="text-caption text-muted-foreground">{h.location}</p>}
                                </div>
                                <StageBadge label={h.stage} className="shrink-0" />
                              </div>
                              <p className="mt-1 text-caption text-muted-foreground">
                                {formatDate(h.date)} · {h.service ?? "—"} · {h.platform}
                              </p>
                              {h.reason && <p className="mt-1 text-caption text-muted-foreground">{h.reason}</p>}
                            </li>
                          ))}
                        </ul>
                        <div className="hidden sm:block">
                          <Table>
                            <TableHeader>
                              <TableRow>
                                <TableHead scope="col" className="px-2 sm:px-4">
                                  Employer
                                </TableHead>
                                <TableHead scope="col" className="px-2 sm:px-4">
                                  Date
                                </TableHead>
                                <TableHead scope="col" className="px-2 sm:px-4">
                                  Service
                                </TableHead>
                                <TableHead scope="col" className="px-2 sm:px-4">
                                  Source
                                </TableHead>
                                <TableHead scope="col" className="px-2 sm:px-4">
                                  Stage
                                </TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {rep.hrDetails.map((h, i) => (
                                <TableRow key={i}>
                                  <TableCell className="h-10 px-2 py-2 sm:h-11 sm:px-4 sm:py-2.5 min-w-44 whitespace-normal">
                                    <span className="font-medium">{h.name}</span>
                                    {h.location && <div className="text-caption text-muted-foreground">{h.location}</div>}
                                  </TableCell>
                                  <TableCell className="h-10 px-2 py-2 sm:h-11 sm:px-4 sm:py-2.5">{formatDate(h.date)}</TableCell>
                                  <TableCell className="h-10 px-2 py-2 sm:h-11 sm:px-4 sm:py-2.5">{h.service ?? "—"}</TableCell>
                                  <TableCell className="h-10 px-2 py-2 sm:h-11 sm:px-4 sm:py-2.5">
                                    <Badge variant={h.platform === "Other" ? "muted" : "outline"}>{h.platform}</Badge>
                                  </TableCell>
                                  <TableCell className="h-10 px-2 py-2 sm:h-11 sm:px-4 sm:py-2.5 whitespace-normal">
                                    <StageBadge label={h.stage} />
                                    {h.reason && <div className="mt-1 text-caption text-muted-foreground">{h.reason}</div>}
                                  </TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                        </div>
                      </>
                    ) : (
                      <EmptyState
                        bordered={false}
                        className="py-8"
                        title="No HR service enquiries this week"
                        description="New HR service enquiries appear here once they are imported."
                      />
                    )}
                  </Panel>
                  <Panel title="Non-conversion reasons" code="C3" description="Leads that became lost / not converted this week">
                    {rep.nonConversion.length ? (
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead scope="col" className="px-2 sm:px-4">
                              Lead type
                            </TableHead>
                            <TableHead scope="col" className="px-2 sm:px-4">
                              Reason
                            </TableHead>
                            <TableHead scope="col" className="px-2 sm:px-4 text-right">
                              Leads
                            </TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {rep.nonConversion.map((r, i) => (
                            <TableRow key={i}>
                              <TableCell className="h-10 px-2 py-2 sm:h-11 sm:px-4 sm:py-2.5">
                                <TypeBadge type={r.type} />
                              </TableCell>
                              <TableCell className="h-10 px-2 py-2 sm:h-11 sm:px-4 sm:py-2.5 whitespace-normal">{r.reason}</TableCell>
                              <TableCell className="h-10 px-2 py-2 sm:h-11 sm:px-4 sm:py-2.5 text-right font-medium">
                                {formatInt(r.count)}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    ) : (
                      <EmptyState bordered={false} className="py-8" title="No leads were lost this week" />
                    )}
                  </Panel>
                  <Panel
                    title="Team performance"
                    code="G"
                    description="By the “assigned to” value in the CRM export"
                    className="xl:col-span-2"
                  >
                    {rep.people.length ? (
                      <>
                        <ul className="-my-1 divide-y divide-border sm:hidden" aria-label="Team performance">
                          {rep.people.map((p, i) => (
                            <li key={i} className="py-3">
                              <div className="flex items-baseline justify-between gap-3">
                                <span className="min-w-0 truncate text-label font-medium text-foreground">{p.person}</span>
                                <span className="shrink-0 text-caption text-muted-foreground">{p.team}</span>
                              </div>
                              <dl className="mt-2 grid grid-cols-4 gap-2">
                                {[
                                  ["New", p.newLeads, false],
                                  ["Conv.", p.conversions, false],
                                  ["Open", p.open, false],
                                  ["Overdue", p.overdue, p.overdue > 0],
                                ].map(([label, value, bad]) => (
                                  <div key={String(label)} className="min-w-0">
                                    <dt className="truncate text-caption text-muted-foreground">{label}</dt>
                                    <dd className={`text-sm font-semibold tabular-nums ${bad ? "text-destructive" : "text-foreground"}`}>
                                      {formatInt(Number(value))}
                                    </dd>
                                  </div>
                                ))}
                              </dl>
                            </li>
                          ))}
                        </ul>
                        <div className="hidden sm:block">
                          <Table>
                            <TableHeader>
                              <TableRow>
                                <TableHead scope="col" className="px-2 sm:px-4">
                                  Person
                                </TableHead>
                                <TableHead scope="col" className="px-2 sm:px-4">
                                  Team
                                </TableHead>
                                <TableHead scope="col" className="px-2 sm:px-4 text-right">
                                  New leads
                                </TableHead>
                                <TableHead scope="col" className="px-2 sm:px-4 text-right">
                                  Conversions
                                </TableHead>
                                <TableHead scope="col" className="px-2 sm:px-4 text-right">
                                  Open workload
                                </TableHead>
                                <TableHead scope="col" className="px-2 sm:px-4 text-right">
                                  Overdue follow-ups
                                </TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {rep.people.map((p, i) => (
                                <TableRow key={i}>
                                  <TableCell className="h-10 px-2 py-2 sm:h-11 sm:px-4 sm:py-2.5 font-medium">{p.person}</TableCell>
                                  <TableCell className="h-10 px-2 py-2 sm:h-11 sm:px-4 sm:py-2.5 text-muted-foreground">{p.team}</TableCell>
                                  <TableCell className="h-10 px-2 py-2 sm:h-11 sm:px-4 sm:py-2.5 text-right">
                                    {formatInt(p.newLeads)}
                                  </TableCell>
                                  <TableCell className="h-10 px-2 py-2 sm:h-11 sm:px-4 sm:py-2.5 text-right">
                                    {formatInt(p.conversions)}
                                  </TableCell>
                                  <TableCell className="h-10 px-2 py-2 sm:h-11 sm:px-4 sm:py-2.5 text-right">{formatInt(p.open)}</TableCell>
                                  <TableCell
                                    className={cn(
                                      "h-10 px-2 py-2 sm:h-11 sm:px-4 sm:py-2.5 text-right",
                                      p.overdue ? "font-medium text-destructive" : undefined,
                                    )}
                                  >
                                    {formatInt(p.overdue)}
                                  </TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                        </div>
                      </>
                    ) : (
                      <EmptyState
                        bordered={false}
                        className="py-8"
                        icon={UsersIcon}
                        title="No team data"
                        description="There are no “assigned to” values in the imported data. Map the column during the next Excel import to see team performance."
                      />
                    )}
                    {rep.services.length > 0 && (
                      <p className="mt-4 text-caption text-muted-foreground">
                        HR services this week:{" "}
                        {rep.services
                          .map((s) => `${s.service} ${s.enquiries} enquiries / ${s.converted} converted (${formatPct(s.conversionRate)} of this week's enquiries)`)
                          .join(" · ")}
                      </p>
                    )}
                  </Panel>
                </div>
              </Disclosure>
            </>
          )}
          {bd && <BdMISBlock report={bd} />}
        </>
      )}
    </PageContainer>
  )
}
