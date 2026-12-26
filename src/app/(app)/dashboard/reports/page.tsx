import { Suspense } from "react"
import type { Metadata } from "next"
import { HoverLink as Link } from "@/components/hover-link"
import { DownloadIcon } from "lucide-react"
import { PageContainer } from "@/components/page-header"
import { HeroChip, PageHero } from "@/components/page-hero"
import { PageSkeleton } from "@/components/page-skeleton"
import { Disclosure } from "@/components/sdk/disclosure"
import { AppDropdown } from "@/components/ui/app-dropdown"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { and, between, count, eq, isNull, sql } from "drizzle-orm"
import * as s from "@/db/schema"
import { BdMISBlock } from "@/components/business-development/mis-block"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { bdReport } from "@/lib/business-development/service"
import { clientProfile } from "@/lib/client-profile"
import { DayInput } from "@/components/form/day-input"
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
import { organisationPageData } from "@/lib/organisation-context"
import { inTurn } from "@/lib/in-turn"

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
  const fromParam = first(sp.from),
    toParam = first(sp.to)
  const { settings, today, from, to, analyticsLeads, stageLabels } = await organisationPageData("reports", user, [fromParam ?? "", toParam ?? ""], async (tx) => {
    // settings.dataMode replaces the separate getDataMode query on the same row; stages are independent.
    const [settings, stages] = await inTurn(
      () => getSettings(tx),
      () => tx.select({ label: s.stageDefinitions.label }).from(s.stageDefinitions).where(eq(s.stageDefinitions.isActive, true)),
    )
    const demo = settings.dataMode === "demo"
    const today = todayFn(settings.timeZone)
    // Business performance analytics filters: date range + lead source + current stage.
    let from = isISODate(fromParam) ? fromParam : `${today.slice(0, 7)}-01`
    let to = isISODate(toParam) ? toParam : today
    if (from > to) [from, to] = [to, from]
    // Counted by the database: every enquiry of the organisation used to be sent here to be counted.
    const analyticsLeads = await tx
      .select({
        leadType: s.leads.leadType,
        platform: s.leads.platform,
        sourceName: s.leadSources.name,
        stageLabel: s.stageDefinitions.label,
        stageCategory: s.stageDefinitions.category,
        enquiryDate: sql<string>`min(${s.leads.enquiryDate})::text`,
        n: count(),
      })
      .from(s.leads)
      .innerJoin(s.stageDefinitions, eq(s.stageDefinitions.id, s.leads.stageId))
      .leftJoin(s.leadSources, eq(s.leadSources.id, s.leads.sourceId))
      .where(and(eq(s.leads.isDemo, demo), isNull(s.leads.archivedAt), between(s.leads.enquiryDate, from, to)))
      .groupBy(s.leads.leadType, s.leads.platform, s.leadSources.name, s.stageDefinitions.label, s.stageDefinitions.category)
    return { settings, today, from, to, analyticsLeads, stageLabels: [...new Set(stages.map((x) => x.label))].sort() }
  })
  const w = resolveWeek(undefined, today, settings.weekStartDay)
  const m = resolveMonth(undefined, today)
  const source = (PLATFORMS as readonly string[]).includes(first(sp.source) ?? "") ? first(sp.source)! : "all"
  const stage = stageLabels.includes(first(sp.stage) ?? "") ? first(sp.stage)! : "all"
  const analytics = summariseAnalytics(analyticsLeads, { from, to, source, stage })
  // BD money (quotations / invoices / payments) for the same date range, where the module is on.
  const bd = !(await bdModulePromise) ? null : await bdReport(from, to)
  const week = `/api/exports/weekly?week=${w.range.from}`
  const month = `/api/exports/monthly?month=${m.month.slice(0, 7)}`
  const reports = [
    {
      title: "Weekly report",
      desc: "How this week went: people, employers, follow-ups and money.",
      view: "/dashboard/weekly",
      downloads: [
        ["Excel", `${week}&format=xlsx`],
        ["CSV", `${week}&format=csv`],
      ],
    },
    {
      title: "Monthly report",
      desc: "This month next to last month, the quarter and the year.",
      view: "/dashboard/monthly",
      downloads: [
        ["Excel", `${month}&format=xlsx`],
        ["CSV", `${month}&format=csv`],
      ],
    },
    {
      title: "Candidate list",
      desc: "Every candidate, with their stage and next follow-up.",
      view: "/dashboard/candidates",
      downloads: [["Excel", "/api/exports/leads?type=candidate&format=xlsx"]],
    },
    {
      title: "Employer list",
      desc: "Every employer, with their stage and next follow-up.",
      view: "/dashboard/employers",
      downloads: [["Excel", "/api/exports/leads?type=employer&format=xlsx"]],
    },
    {
      title: "HR services list",
      desc: "Every HR service enquiry, with its stage and next follow-up.",
      view: "/dashboard/hr-services",
      downloads: [["Excel", "/api/exports/leads?type=hr_service&format=xlsx"]],
    },
    {
      title: "Income",
      desc: "Every income record and every payment with its date.",
      view: "/dashboard/income",
      downloads: [["Excel", "/api/exports/income?format=xlsx"]],
    },
    {
      title: "Goals",
      desc: "Each income goal, why it was not reached and what could help.",
      view: "/dashboard/income",
      downloads: [["Excel", "/api/exports/targets?format=xlsx"]],
    },
    {
      title: "Who still owes us: recruitment",
      desc: "Billed recruitment and HR service money that is not paid yet.",
      view: "/dashboard/income",
      downloads: [["Excel", "/api/exports/recruitment-balances?format=xlsx"]],
    },
    {
      title: "Who still owes us: Business Development",
      desc: "Every Business Development invoice, what is paid and what is left.",
      view: "/dashboard/invoices",
      downloads: [["Excel", "/api/exports/bd-balances?format=xlsx"]],
      bd: true,
    },
  ]
  // The recruitment-client profile has no Business Development module, so its balances report is not offered either.
  const shown = clientProfile() === "recruitment" ? reports.filter((r) => !r.bd) : reports
  // A filtered address is someone looking at the figures.
  const figuresOpen = ["from", "to", "source", "stage"].some((k) => first(sp[k]) !== undefined)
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
      <Card>
        <CardHeader>
          <CardTitle>Which report do you want?</CardTitle>
          <CardDescription>Press Excel or CSV to download it.</CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="divide-y divide-border">
            {shown.map((r) => (
              <li key={r.title} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
                <div className="min-w-0 flex-[1_1_16rem]">
                  <h3 className="text-label font-semibold">
                    <Link
                      href={r.view}
                      title="Open on screen"
                      className="rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {r.title}
                    </Link>
                  </h3>
                  <p className="text-body-sm text-muted-foreground">{r.desc}</p>
                </div>
                <div className="flex shrink-0 gap-2">
                  {r.downloads.map(([label, href]) => (
                    <Button
                      nativeButton={false}
                      key={href}
                      variant="outline"
                      size="sm"
                      render={<a href={href} aria-label={`${r.title} (${label})`} />}
                    >
                      <DownloadIcon />
                      {label}
                    </Button>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
      <p className="text-body-sm text-muted-foreground">Need a PDF? Open the Weekly or Monthly report, press Export, then Print / PDF.</p>
      <Disclosure title="Look at the figures" summary="Count enquiries by date, source and stage" defaultOpen={figuresOpen}>
        <div className="grid min-w-0 gap-4 *:min-w-0">
          <Card>
            <CardHeader>
              <CardTitle>Business performance analytics</CardTitle>
              <CardDescription>
                Enquiries by date, lead source and current stage. Conversion is the share now at a won stage.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <form method="get" className="flex flex-wrap items-end gap-2">
                <label className="grid gap-1 text-xs text-muted-foreground">
                  From
                  <DayInput name="from" defaultValue={from} className="h-9 bg-background text-sm" />
                </label>
                <label className="grid gap-1 text-xs text-muted-foreground">
                  To
                  <DayInput name="to" defaultValue={to} className="h-9 bg-background text-sm" />
                </label>
                <div className="grid gap-1 text-xs text-muted-foreground">
                  Lead source
                  <AppDropdown
                    name="source"
                    aria-label="Lead source"
                    defaultValue={source}
                    options={[{ value: "all", label: "All sources" }, ...PLATFORMS.map((x) => ({ value: x, label: PLATFORM_LABEL[x] }))]}
                    className="sm:h-9"
                  />
                </div>
                <div className="grid gap-1 text-xs text-muted-foreground">
                  Stage
                  <AppDropdown
                    name="stage"
                    aria-label="Stage"
                    defaultValue={stage}
                    options={[{ value: "all", label: "All stages" }, ...stageLabels.map((x) => ({ value: x, label: x }))]}
                    className="sm:h-9"
                  />
                </div>
                <Button type="submit" size="sm">
                  Apply filters
                </Button>
                <Button nativeButton={false} size="sm" variant="outline" render={<Link href="/dashboard/reports" />}>
                  Reset
                </Button>
              </form>
              <p className="text-body-sm">
                <b>{formatInt(analytics.total)}</b> enquiries · <b>{formatInt(analytics.won)}</b> won ({formatPct(analytics.conversionPct)})
                · {formatInt(analytics.open)} open · {formatInt(analytics.lost)} lost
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
        </div>
      </Disclosure>
      <p className="text-caption text-muted-foreground">
        Downloaded files are protected against spreadsheet formula injection: cells that start with =, +, - or @ are saved as plain text.
      </p>
    </PageContainer>
  )
}
