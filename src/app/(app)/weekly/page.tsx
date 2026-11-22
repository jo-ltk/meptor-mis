import { Suspense } from "react"
import type { Metadata } from "next"
import { InfoIcon, TriangleAlertIcon, UsersIcon } from "lucide-react"
import { DataFreshness } from "@/components/data-freshness"
import { EmptyState, NoDataEmpty } from "@/components/empty-state"
import { PageContainer } from "@/components/page-header"
import { HeroChip, PageHero } from "@/components/page-hero"
import { PageSkeleton } from "@/components/page-skeleton"
import { ExportButtons, PeriodStepper } from "@/components/report-actions"
import { SectionTable } from "@/components/report-tables"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { addDays, formatDate, formatRangeShort, isoWeekNumber } from "@/lib/dates"
import { LEAD_TYPE_LABEL } from "@/lib/domain"
import { BdMISBlock } from "@/components/business-development/mis-block"
import { bdReport } from "@/lib/business-development/service"
import { formatInt, formatPct } from "@/lib/format"
import { reportContext } from "@/lib/page-context"
import { first, type SearchParams } from "@/lib/period"
import { resolveWeek } from "@/lib/report-periods"
import { weekly } from "@/lib/reporting/reports"

export const metadata: Metadata = { title: "Weekly MIS" }

type Props = { searchParams: Promise<SearchParams> }

const WEEKDAY = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]

export default function WeeklyPage(props: Props) {
  return (
    <Suspense fallback={<PageSkeleton cards={0} charts={4} />}>
      <Content {...props} />
    </Suspense>
  )
}

async function Content({ searchParams }: Props) {
  const ctx = await reportContext(searchParams)
  const w = resolveWeek(first(ctx.sp.week), ctx.today, ctx.settings.weekStartDay)
  const rep = weekly(ctx.engine, w.range)
  const hasRecruitment = ctx.engine.leads.length > 0 || ctx.engine.income.length > 0
  const bd = await bdReport(w.range.from, w.range.to)
  const hasBd = bd.enquiries.received + bd.followUps.completed + bd.quotations.created + bd.work.started + bd.invoices.issued > 0 || bd.finance.length > 0
  return (
    <PageContainer>
      <PageHero
        eyebrow={`Week ${isoWeekNumber(addDays(w.range.from, 3))} · ${formatRangeShort(w.range)}`}
        title="Weekly MIS"
        chips={
          <>
            <DataFreshness imports={ctx.imports} today={ctx.today} />
            <HeroChip label="Weeks start on" value={WEEKDAY[ctx.settings.weekStartDay]} />
            <HeroChip label="Time zone" value={ctx.settings.timeZone} />
          </>
        }
        filters={<PeriodStepper param="week" kind="date" value={w.range.from} prev={w.prev} next={w.next} />}
        action={<ExportButtons base={`/api/exports/weekly?week=${w.range.from}`} canExport={ctx.canExport} />}
      />
      {!hasRecruitment && !hasBd ? (
        <NoDataEmpty canImport={ctx.canImport} />
      ) : (
        <>
          {hasRecruitment && <>
          {rep.stale && (
            <Alert variant="warning">
              <TriangleAlertIcon />
              <AlertDescription>
                <span>
                  <strong>The latest import is from {formatDate(rep.lastImportDate)},</strong> before the end of this week. Upload a newer export so stage changes for the whole week are included.
                </span>
              </AlertDescription>
            </Alert>
          )}
          <div className="grid gap-1">
            <h2 className="text-xl font-semibold">Recruitment</h2>
            <p className="flex items-start gap-2 text-caption text-muted-foreground">
              <InfoIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              <span>Follows the Weekly Update Sheet. Enquiries are counted by enquiry date; each stage counts once, in the week a lead first reached it (or a later stage); income by payment date; currencies are never mixed.</span>
            </p>
          </div>
          <div className="grid gap-4 *:min-w-0 xl:grid-cols-2">
            {rep.sections.map((s) => (
              <SectionTable key={s.id} section={s} />
            ))}
          </div>
          <div className="grid gap-4 *:min-w-0 xl:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>C2. HR service enquiries received</CardTitle>
                <CardDescription>Employer, location, service and current status</CardDescription>
              </CardHeader>
              <CardContent>
                {rep.hrDetails.length ? (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Employer</TableHead>
                        <TableHead>Date</TableHead>
                        <TableHead>Service</TableHead>
                        <TableHead>Source</TableHead>
                        <TableHead>Stage</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {rep.hrDetails.map((h, i) => (
                        <TableRow key={i}>
                          <TableCell className="min-w-44 whitespace-normal">
                            <span className="font-medium">{h.name}</span>
                            {h.location && <div className="text-caption text-muted-foreground">{h.location}</div>}
                          </TableCell>
                          <TableCell className="whitespace-nowrap">{formatDate(h.date)}</TableCell>
                          <TableCell>{h.service ?? "—"}</TableCell>
                          <TableCell>
                            <Badge variant={h.platform === "Google" ? "secondary" : "outline"}>{h.platform}</Badge>
                          </TableCell>
                          <TableCell className="whitespace-normal">
                            <Badge variant="outline">{h.stage}</Badge>
                            {h.reason && <div className="mt-1 text-caption text-muted-foreground">{h.reason}</div>}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                ) : (
                  <EmptyState bordered={false} className="py-8" title="No HR service enquiries this week" description="New HR service enquiries appear here once they are imported." />
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>C3. Non-conversion reasons</CardTitle>
                <CardDescription>Leads that became lost / not converted this week</CardDescription>
              </CardHeader>
              <CardContent>
                {rep.nonConversion.length ? (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Lead type</TableHead>
                        <TableHead>Reason</TableHead>
                        <TableHead className="text-right">Leads</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {rep.nonConversion.map((r, i) => (
                        <TableRow key={i}>
                          <TableCell>{LEAD_TYPE_LABEL[r.type]}</TableCell>
                          <TableCell className="whitespace-normal">{r.reason}</TableCell>
                          <TableCell className="text-right font-medium">{formatInt(r.count)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                ) : (
                  <EmptyState bordered={false} className="py-8" title="No leads were lost this week" />
                )}
              </CardContent>
            </Card>
            <Card className="xl:col-span-2">
              <CardHeader>
                <CardTitle>G. Team performance</CardTitle>
                <CardDescription>By the &quot;assigned to&quot; value in the CRM export</CardDescription>
              </CardHeader>
              <CardContent>
                {rep.people.length ? (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Person</TableHead>
                        <TableHead>Team</TableHead>
                        <TableHead className="text-right">New leads</TableHead>
                        <TableHead className="text-right">Conversions</TableHead>
                        <TableHead className="text-right">Open workload</TableHead>
                        <TableHead className="text-right">Overdue follow-ups</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {rep.people.map((p, i) => (
                        <TableRow key={i}>
                          <TableCell className="font-medium">{p.person}</TableCell>
                          <TableCell className="text-muted-foreground">{p.team}</TableCell>
                          <TableCell className="text-right tabular-nums">{formatInt(p.newLeads)}</TableCell>
                          <TableCell className="text-right">{formatInt(p.conversions)}</TableCell>
                          <TableCell className="text-right">{formatInt(p.open)}</TableCell>
                          <TableCell className={p.overdue ? "text-right font-medium text-destructive" : "text-right"}>{formatInt(p.overdue)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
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
                    HR services this week: {rep.services.map((s) => `${s.service} ${s.enquiries} enquiries / ${s.converted} converted (${formatPct(s.conversionRate)})`).join(" · ")}
                  </p>
                )}
              </CardContent>
            </Card>
          </div>
          </>}
          <BdMISBlock report={bd} />
        </>
      )}
    </PageContainer>
  )
}
