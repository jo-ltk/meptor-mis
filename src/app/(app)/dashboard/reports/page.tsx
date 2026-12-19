import { Suspense } from "react"
import type { Metadata } from "next"
import Link from "next/link"
import { ChartColumnIcon, CalendarDaysIcon, DownloadIcon, FileSpreadsheetIcon } from "lucide-react"
import { PageContainer } from "@/components/page-header"
import { HeroChip, PageHero } from "@/components/page-hero"
import { PageSkeleton } from "@/components/page-skeleton"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { and, eq, isNull } from "drizzle-orm"
import * as s from "@/db/schema"
import { BdMISBlock } from "@/components/business-development/mis-block"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { bdReport } from "@/lib/business-development/service"
import { clientProfile } from "@/lib/client-profile"
import { formatLongDate, isISODate, today as todayFn } from "@/lib/dates"
import { PLATFORM_LABEL, PLATFORMS } from "@/lib/domain"
import { formatInt, formatPct } from "@/lib/format"
import { isModuleEnabledFor } from "@/lib/modules/access"
import { can } from "@/lib/permissions"
import { first, type SearchParams } from "@/lib/period"
import { summariseAnalytics } from "@/lib/reporting/business-analytics"
import { resolveMonth, resolveWeek } from "@/lib/report-periods"
import { requirePage } from "@/lib/session"
import { getSettings } from "@/lib/settings"
import { withActiveOrganisationContext } from "@/lib/organisation-context"

export const metadata: Metadata = { title: "Reports and exports" }

export default function ReportsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return (
    <Suspense fallback={<PageSkeleton cards={0} charts={4} />}>
      <Content searchParams={searchParams} />
    </Suspense>
  )
}

async function Content({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requirePage("reports:export")
  const sp = await searchParams
  const bdModulePromise =
    clientProfile() === "recruitment" || !can(user.role, "bd:view")
      ? Promise.resolve(false)
      : isModuleEnabledFor(user, "business-development")
  const { settings, analyticsLeads, stageLabels } = await withActiveOrganisationContext(user.id, user.activeOrganisationId, async (tx) => {
    // settings.dataMode replaces the separate getDataMode query on the same row; stages are independent.
    const [settings, stages] = await Promise.all([
      getSettings(tx),
      tx.select({ label: s.stageDefinitions.label }).from(s.stageDefinitions).where(eq(s.stageDefinitions.isActive, true)),
    ])
    const demo = settings.dataMode === "demo"
    const analyticsLeads = await tx
      .select({
        leadType: s.leads.leadType,
        platform: s.leads.platform,
        sourceName: s.leadSources.name,
        stageLabel: s.stageDefinitions.label,
        stageCategory: s.stageDefinitions.category,
        enquiryDate: s.leads.enquiryDate,
      })
      .from(s.leads)
      .innerJoin(s.stageDefinitions, eq(s.stageDefinitions.id, s.leads.stageId))
      .leftJoin(s.leadSources, eq(s.leadSources.id, s.leads.sourceId))
      .where(and(eq(s.leads.isDemo, demo), isNull(s.leads.archivedAt)))
    return { settings, analyticsLeads, stageLabels: [...new Set(stages.map((x) => x.label))].sort() }
  })
  const today = todayFn(settings.timeZone)
  const w = resolveWeek(undefined, today, settings.weekStartDay)
  const m = resolveMonth(undefined, today)
  // Business performance analytics filters: date range + lead source + current stage.
  const fromParam = first(sp.from),
    toParam = first(sp.to)
  let from = isISODate(fromParam) ? fromParam : `${today.slice(0, 7)}-01`
  let to = isISODate(toParam) ? toParam : today
  if (from > to) [from, to] = [to, from]
  const source = (PLATFORMS as readonly string[]).includes(first(sp.source) ?? "") ? first(sp.source)! : "all"
  const stage = stageLabels.includes(first(sp.stage) ?? "") ? first(sp.stage)! : "all"
  const analytics = summariseAnalytics(analyticsLeads, { from, to, source, stage })
  // BD money (quotations / invoices / payments) for the same date range, where the module is on.
  const bd = !(await bdModulePromise) ? null : await bdReport(from, to)
  const cards = [
    {
      icon: CalendarDaysIcon,
      title: "Weekly MIS",
      desc: "Candidate, employer and HR-service performance, follow-ups, income and team performance for one week.",
      view: "/dashboard/weekly",
      downloads: [
        ["This week (Excel)", `/api/exports/weekly?week=${w.range.from}&format=xlsx`],
        ["This week (CSV)", `/api/exports/weekly?week=${w.range.from}&format=csv`],
      ],
    },
    {
      icon: ChartColumnIcon,
      title: "Monthly MIS",
      desc: "Month vs previous month, change, quarter-to-date and financial-year-to-date.",
      view: "/dashboard/monthly",
      downloads: [
        ["This month (Excel)", `/api/exports/monthly?month=${m.month.slice(0, 7)}&format=xlsx`],
        ["This month (CSV)", `/api/exports/monthly?month=${m.month.slice(0, 7)}&format=csv`],
      ],
    },
    {
      icon: FileSpreadsheetIcon,
      title: "Lead lists",
      desc: "Every lead with its current stage, source, owner and follow-up date.",
      view: "/dashboard/candidates",
      downloads: [
        ["Candidates", "/api/exports/leads?type=candidate&format=xlsx"],
        ["Employers", "/api/exports/leads?type=employer&format=xlsx"],
        ["HR services", "/api/exports/leads?type=hr_service&format=xlsx"],
      ],
    },
    {
      icon: FileSpreadsheetIcon,
      title: "Income and payments",
      desc: "Income records with status, amount and collected total, plus every payment with its date.",
      view: "/dashboard/income",
      downloads: [["Income (Excel)", "/api/exports/income?format=xlsx"]],
    },
    {
      icon: FileSpreadsheetIcon,
      title: "Targets, reasons and suggestions",
      desc: "Income targets per period and income type, with the recorded reason for not achieving them and the suggestion for facing the barrier.",
      view: "/dashboard/income",
      downloads: [["Targets (Excel)", "/api/exports/targets?format=xlsx"]],
    },
    {
      icon: FileSpreadsheetIcon,
      title: "Business Development balances",
      desc: "Every BD invoice with paid and outstanding amounts today, plus every payment with its allocated and unapplied amounts.",
      view: "/dashboard/invoices",
      downloads: [["BD balances (Excel)", "/api/exports/bd-balances?format=xlsx"]],
    },
    {
      icon: FileSpreadsheetIcon,
      title: "Recruitment outstanding balances",
      desc: "Invoiced candidate, employer and HR-service income with payments received and balances outstanding today.",
      view: "/dashboard/income",
      downloads: [["Recruitment balances (Excel)", "/api/exports/recruitment-balances?format=xlsx"]],
    },
  ] as const
  // The recruitment-client profile has no Business Development module, so its balances report is not offered either.
  const shown = clientProfile() === "recruitment" ? cards.filter((c) => c.title !== "Business Development balances") : cards
  return (
    <PageContainer>
      <PageHero
        eyebrow={formatLongDate(today)}
        title="Reports and exports"
        chips={
          <>
            <HeroChip label="Formats" value="Excel · CSV" />
            <HeroChip label="Same calculations as the screens" />
          </>
        }
        action={
          <Button nativeButton={false} size="lg" render={<a href="/api/template" />}>
            <DownloadIcon />
            Import template
          </Button>
        }
      />
      <p className="-mb-2 max-w-4xl text-body-sm text-muted-foreground">
        Download reports as Excel or CSV. For PDF, open the Weekly or Monthly MIS and use Export, then Print / PDF (choose “Save as PDF”).
      </p>
      <Card>
        <CardHeader>
          <CardTitle>Business performance analytics</CardTitle>
          <CardDescription>Enquiries by date, lead source and current stage. Conversion is the share now at a won stage.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <form method="get" className="flex flex-wrap items-end gap-2">
            <label className="grid gap-1 text-xs text-muted-foreground">
              From
              <input
                type="date"
                name="from"
                defaultValue={from}
                className="h-9 rounded-md border border-input bg-background px-3 text-sm"
              />
            </label>
            <label className="grid gap-1 text-xs text-muted-foreground">
              To
              <input type="date" name="to" defaultValue={to} className="h-9 rounded-md border border-input bg-background px-3 text-sm" />
            </label>
            <label className="grid gap-1 text-xs text-muted-foreground">
              Lead source
              <select name="source" defaultValue={source} className="h-9 rounded-md border border-input bg-background px-3 text-sm">
                <option value="all">All sources</option>
                {PLATFORMS.map((x) => (
                  <option key={x} value={x}>
                    {PLATFORM_LABEL[x]}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-xs text-muted-foreground">
              Stage
              <select name="stage" defaultValue={stage} className="h-9 rounded-md border border-input bg-background px-3 text-sm">
                <option value="all">All stages</option>
                {stageLabels.map((x) => (
                  <option key={x} value={x}>
                    {x}
                  </option>
                ))}
              </select>
            </label>
            <Button type="submit" size="sm">
              Apply filters
            </Button>
            <Button nativeButton={false} size="sm" variant="outline" render={<Link href="/dashboard/reports" />}>
              Reset
            </Button>
          </form>
          <p className="text-body-sm">
            <b>{formatInt(analytics.total)}</b> enquiries · <b>{formatInt(analytics.won)}</b> won ({formatPct(analytics.conversionPct)}) ·{" "}
            {formatInt(analytics.open)} open · {formatInt(analytics.lost)} lost
          </p>
          <div className="grid gap-4 md:grid-cols-3">
            {(
              [
                ["By lead source", analytics.bySource],
                ["By type", analytics.byType],
                ["By current stage", analytics.byStage],
              ] as const
            ).map(([title, rows]) => (
              <div key={title}>
                <h3 className="mb-2 text-label font-semibold">{title}</h3>
                {rows.length ? (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{title.replace("By ", "")}</TableHead>
                        <TableHead className="text-right">Enquiries</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {rows.map((r) => (
                        <TableRow key={r.label}>
                          <TableCell className="whitespace-normal">{r.label}</TableCell>
                          <TableCell className="text-right font-semibold">{formatInt(r.count)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                ) : (
                  <p className="text-body-sm text-muted-foreground">No enquiries match these filters.</p>
                )}
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
      {bd && <BdMISBlock report={bd} />}
      <div className="grid gap-4 *:min-w-0 md:grid-cols-2">
        {shown.map((c) => (
          <Card key={c.title}>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
                  <c.icon className="size-3.5" aria-hidden />
                </span>
                {c.title}
              </CardTitle>
              <CardDescription>{c.desc}</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-2">
              {c.downloads.map(([label, href]) => (
                <Button nativeButton={false} key={href} variant="outline" size="sm" render={<a href={href} />}>
                  <DownloadIcon />
                  {label}
                </Button>
              ))}
            </CardContent>
            <CardFooter>
              <Button nativeButton={false} variant="link" className="min-h-8" render={<Link href={c.view} />}>
                Open on screen
              </Button>
            </CardFooter>
          </Card>
        ))}
      </div>
      <p className="text-caption text-muted-foreground">
        Downloaded files are protected against spreadsheet formula injection: cells that start with =, +, - or @ are saved as plain text.
      </p>
    </PageContainer>
  )
}
