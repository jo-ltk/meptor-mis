import { HoverLink as Link } from "@/components/hover-link"
import { ArrowLeftIcon, DownloadIcon, InfoIcon } from "lucide-react"
import { DataFreshness } from "@/components/data-freshness"
import { EmptyState, NoDataEmpty } from "@/components/empty-state"
import { PageContainer } from "@/components/page-header"
import { HeroChip, PageHero } from "@/components/page-hero"
import { PeriodFilter } from "@/components/period-filter"
import { Badge } from "@/components/ui/badge"
import { OverdueBadge, overdueStrip } from "@/components/sdk/overdue-badge"
import { cn } from "@/lib/utils"
import { StageBadge } from "@/components/sdk/stage-badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { LinkTabs } from "@/components/sdk/link-tabs"
import { daysBetween, formatDate, formatRangeShort } from "@/lib/dates"
import { moduleForLeadType, partForLeadType } from "@/lib/modules/registry"
import { requireModulePage, requirePartPage } from "@/lib/session"
import { LEAD_TYPE_LABEL, LEAD_TYPES, PAID_PLATFORM_LABEL, PLATFORM_LABEL, PLATFORMS, type LeadType } from "@/lib/domain"
import { formatInt, formatPct } from "@/lib/format"
import { reportContext } from "@/lib/page-context"
import { first, PRESETS, type SearchParams } from "@/lib/period"
import { LEAD_WORDS } from "@/lib/recruitment/lead-view"
import { pct } from "@/lib/reporting/engine"
import { employerPerformance, hrServiceStatus } from "@/lib/reporting/client"
import { basisNote, bucketRanges, funnel, hrServicePerformance, nonConversion } from "@/lib/reporting/reports"
import { LeadModuleCharts } from "./lead-module-charts"
import { LeadKpis } from "./lead-figures"
import { ADS_TABS, type AdsPlatform } from "./ads-module"

const META: Record<LeadType, { title: string; description: string; plural: string }> = {
  candidate: {
    title: "Candidate leads",
    description:
      "Job seekers from Google, Meta and other sources and how far they progressed: contacted, screening, registration, CV shared, interview, selection and joining.",
    plural: "candidate leads",
  },
  employer: {
    title: "Employer leads",
    description:
      "Companies that asked Meptor to recruit: requirements, fee discussion, proposals, agreements, active recruitment, placements and joinings.",
    plural: "employer leads",
  },
  hr_service: {
    title: "Other HR services",
    description:
      "Enquiries for HR consultancy, payroll, compliance and other services: consultation, commercial discussion, proposal, agreement, follow-up and conversion.",
    plural: "HR service enquiries",
  },
}

/**
 * The figures and charts of one type. Without `platform` they cover every source (Google, Meta and Other side by side).
 * With it the engine itself only receives that platform's records, so nothing of the other platform or of Other can leak in.
 */
export async function LeadModule({
  type,
  searchParams,
  platform,
}: {
  type: LeadType
  searchParams: Promise<SearchParams>
  platform?: AdsPlatform
}) {
  // The Ads pages reuse this view for their own platform and stay available; the lead pages belong to their module.
  if (!platform) {
    const part = partForLeadType(type)
    await Promise.all([requireModulePage(moduleForLeadType(type)!), ...(part ? [requirePartPage(part)] : [])])
  }
  // Only this lead type's leads and history; no income, payments or targets (nothing on this page uses money).
  const ctx = await reportContext(searchParams, { platform, leadTypes: [type], money: false })
  const m = ctx.engine
  const r = ctx.range
  const meta = META[type]
  const f = funnel(m, r, type, { platform })
  const won = m.wonStage(type)
  const wonCount = won ? m.reached(r, won).length : 0
  const overdue = new Set(m.followUpsOverdue(r, { type }).map((l) => l.id))

  // One pass over the period's enquiries, bucketed by date. The old shape re-scanned every lead for each
  // bucket × platform (52 weeks × 3 platforms × all candidates on a year view).
  const buckets = bucketRanges(r, ctx.settings.weekStartDay)
  const trendCounts = buckets.map(() => ({ count: 0, google: 0, meta: 0, other: 0 }))
  for (const l of m.enquiries(r, { type, platform })) {
    let lo = 0
    let hi = buckets.length - 1
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      if (l.enquiryDate < buckets[mid].range.from) hi = mid - 1
      else if (l.enquiryDate > buckets[mid].range.to) lo = mid + 1
      else {
        trendCounts[mid].count++
        trendCounts[mid][l.platform]++
        break
      }
    }
  }
  const trend: Record<string, string | number>[] = buckets.map(
    (b, i): Record<string, string | number> =>
      platform
        ? { label: b.label, count: trendCounts[i].count }
        : { label: b.label, google: trendCounts[i].google, meta: trendCounts[i].meta, other: trendCounts[i].other },
  )
  // Within one ad platform the split that matters is the lead source (e.g. Facebook, Instagram).
  const sourceCounts = new Map<string, number>()
  if (platform)
    for (const l of m.enquiries(r, { type, platform }))
      sourceCounts.set(l.sourceName ?? "Source not recorded", (sourceCounts.get(l.sourceName ?? "Source not recorded") ?? 0) + 1)
  const sourceRows = [...sourceCounts]
    .sort((a, b) => b[1] - a[1])
    .map(([label, value], i) => ({ key: label, label, value, color: ((i % 5) + 1) as 1 | 2 | 3 | 4 | 5 }))
  const adsLabel = platform ? PAID_PLATFORM_LABEL[platform] : null
  const distribution = m.stageDistribution(type).map((d) => ({ label: d.stage.label, count: d.count }))
  const hasAny = m.leadsOf({ type }).length > 0

  const periodName = formatRangeShort(r)
  const periodLabel = PRESETS.find((p) => p.value === ctx.preset)?.label ?? "Custom dates"
  const total = f.enquiries.total
  const standing = { open: 0, on_hold: 0, won: 0, lost: 0 }
  for (const l of m.leadsOf({ type, platform: platform ?? null })) {
    const c = m.currentStage(l)?.category
    if (c && c in standing) standing[c as keyof typeof standing]++
  }
  // Links from here lead to the records themselves, on the page they belong to.
  const page = platform ? `/dashboard/${platform}-ads` : LEAD_WORDS[type].path
  const records = (query: Record<string, string>) =>
    `${page}?${new URLSearchParams({ ...(platform ? { tab: type } : {}), scope: "all", ...query })}`
  const tabHref = (tab: LeadType) => {
    const query = new URLSearchParams({ tab })
    for (const k of ["period", "from", "to"]) if (first(ctx.sp[k])) query.set(k, first(ctx.sp[k])!)
    return `${page}/statistics?${query}`
  }

  return (
    <PageContainer>
      <PageHero
        eyebrow={periodName}
        title={adsLabel ? `${adsLabel} · ${meta.title}` : meta.title}
        chips={
          <>
            <DataFreshness imports={ctx.imports} today={ctx.today} activityDate={ctx.engine.latestActivityDate()} />
            <HeroChip label="Period" value={periodLabel} />
          </>
        }
        filters={<PeriodFilter preset={ctx.preset} range={r} weekStartsOn={ctx.settings.weekStartDay} />}
        action={
          ctx.canExport &&
          hasAny && (
            <Button
              nativeButton={false}
              size="lg"
              render={<a href={`/api/exports/leads?type=${type}${platform ? `&platform=${platform}` : ""}&format=xlsx`} />}
            >
              <DownloadIcon />
              Export Excel
            </Button>
          )
        }
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href={platform ? `${page}?tab=${type}` : page}
          className="inline-flex w-fit items-center gap-1.5 rounded-sm text-sm font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ArrowLeftIcon aria-hidden className="size-4" />
          Back to {adsLabel ?? (type === "hr_service" ? "Other HR services" : LEAD_WORDS[type].many)}
        </Link>
        {platform && (
          <LinkTabs
            value={type}
            label={`${adsLabel} statistics`}
            items={LEAD_TYPES.map((t) => ({ value: t, label: ADS_TABS[t], href: tabHref(t) }))}
          />
        )}
      </div>
      {!hasAny ? (
        <NoDataEmpty canImport={ctx.canImport} what={adsLabel ? `${adsLabel} ${meta.plural}` : meta.plural} />
      ) : (
        <>
          <p className="-mb-2 max-w-4xl text-body-sm text-muted-foreground">
            {adsLabel ? meta.description.replace("Google, Meta and other sources", adsLabel) : meta.description}
          </p>
          <LeadKpis
            numbers={{
              total,
              google: f.enquiries.google,
              meta: f.enquiries.meta,
              won: wonCount,
              lost: f.lost,
              open: f.open,
              overdue: overdue.size,
              standing,
            }}
            plural={meta.plural}
            adsLabel={adsLabel}
            wonLabel={won?.label ?? null}
            periodName={periodName}
          />
          <p className="-mt-2 text-caption text-muted-foreground">
            <InfoIcon className="mr-1 inline size-3.5 align-text-bottom" aria-hidden />
            {basisNote(f.basis)}
          </p>
          <LeadModuleCharts
            title={LEAD_TYPE_LABEL[type]}
            funnelRows={f.rows}
            enquiries={f.enquiries.total}
            trend={trend}
            platforms={
              platform
                ? sourceRows
                : PLATFORMS.map((p) => ({
                    key: p,
                    label: PLATFORM_LABEL[p],
                    value: f.enquiries[p],
                    color: p === "google" ? 1 : p === "meta" ? 2 : 4,
                  }))
            }
            adsLabel={adsLabel}
            distribution={distribution}
            periodName={periodName}
          />
          <Card>
            <CardHeader>
              <CardTitle>Stage-wise counts and conversion</CardTitle>
              <CardDescription>
                {platform
                  ? `${adsLabel} leads only; conversion % compares each stage with enquiries and with the stage before.`
                  : "Counts by source; conversion % compares each stage with enquiries and with the stage before."}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Stage</TableHead>
                    {!platform && (
                      <>
                        <TableHead className="text-right">Google Ads</TableHead>
                        <TableHead className="text-right">Meta Ads</TableHead>
                        <TableHead className="text-right">Other</TableHead>
                      </>
                    )}
                    <TableHead className="text-right">{adsLabel ?? "Total"}</TableHead>
                    <TableHead className="text-right">% of enquiries</TableHead>
                    <TableHead className="text-right">% of previous stage</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <TableRow className="font-semibold">
                    <TableCell>Total enquiries</TableCell>
                    {!platform && (
                      <>
                        <TableCell className="text-right">{formatInt(f.enquiries.google)}</TableCell>
                        <TableCell className="text-right">{formatInt(f.enquiries.meta)}</TableCell>
                        <TableCell className="text-right">{formatInt(f.enquiries.other)}</TableCell>
                      </>
                    )}
                    <TableCell className="text-right">{formatInt(f.enquiries.total)}</TableCell>
                    <TableCell className="text-right">100.0%</TableCell>
                    <TableCell className="text-right text-muted-foreground">—</TableCell>
                  </TableRow>
                  {f.rows.map((row) => (
                    <TableRow key={row.stageId}>
                      <TableCell className="pl-8 whitespace-normal text-muted-foreground">{row.label}</TableCell>
                      {!platform && (
                        <>
                          <TableCell className="text-right">{formatInt(row.google)}</TableCell>
                          <TableCell className="text-right">{formatInt(row.meta)}</TableCell>
                          <TableCell className="text-right">{formatInt(row.other)}</TableCell>
                        </>
                      )}
                      <TableCell className="text-right font-semibold">{formatInt(row.total)}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatPct(row.pctOfEnquiries === null ? null : Math.min(100, row.pctOfEnquiries))}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatPct(row.pctOfPrevious === null || row.pctOfPrevious > 100 ? null : row.pctOfPrevious)}
                      </TableCell>
                    </TableRow>
                  ))}
                  <TableRow>
                    <TableCell className="pl-8 text-muted-foreground">Lost / not converted</TableCell>
                    {!platform && <TableCell colSpan={3} />}
                    <TableCell className="text-right font-semibold">{formatInt(f.lost)}</TableCell>
                    <TableCell colSpan={2} />
                  </TableRow>
                </TableBody>
              </Table>
            </CardContent>
          </Card>
          {type === "employer" && <EmployerExtras ctx={ctx} records={records} />}
          {type === "hr_service" && <HrExtras ctx={ctx} platform={platform} />}
        </>
      )}
    </PageContainer>
  )
}

function CountBadges({ rows, empty }: { rows: { label: string; count: number }[]; empty: string }) {
  if (!rows.length) return <p className="text-body-sm text-muted-foreground">{empty}</p>
  return (
    <ul className="flex flex-wrap gap-2">
      {rows.map((x) => (
        <li key={x.label}>
          <Badge variant={x.label === "Not recorded" ? "outline" : "secondary"}>
            {x.label} · {formatInt(x.count)}
          </Badge>
        </li>
      ))}
    </ul>
  )
}

/** Positions required, recruitment / placement status and the largest requirements of the employers enquired in the period. */
function EmployerExtras({
  ctx,
  records,
}: {
  ctx: Awaited<ReturnType<typeof reportContext>>
  records: (query: Record<string, string>) => string
}) {
  const e = employerPerformance(ctx.engine, ctx.range)
  return (
    <div className="grid gap-4 *:min-w-0 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle>Positions and status</CardTitle>
          <CardDescription>
            {formatInt(e.enquiries)} employer enquiries in the period · <b>{formatInt(e.positionsRequired)}</b> positions required (
            {formatInt(e.withPositions)} employers stated a number) · {formatInt(e.placements)} placements
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div>
            <p className="mb-1 text-label font-medium">Recruitment status</p>
            <CountBadges rows={e.recruitmentStatus} empty="No employer enquiries in this period." />
          </div>
          <div>
            <p className="mb-1 text-label font-medium">Placement status</p>
            <CountBadges rows={e.placementStatus} empty="No employer enquiries in this period." />
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Employer performance</CardTitle>
          <CardDescription>The ten largest requirements enquired in the period, with stage and status</CardDescription>
        </CardHeader>
        <CardContent>
          {e.employers.length ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Employer</TableHead>
                  <TableHead className="text-right">Positions</TableHead>
                  <TableHead>Stage</TableHead>
                  <TableHead>Recruitment</TableHead>
                  <TableHead>Placement</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {e.employers.map((x) => (
                  <TableRow key={x.id}>
                    <TableCell className="max-w-48 truncate font-medium">
                      <Link href={records({ lead: x.id })} className="hover:underline">
                        {x.name}
                      </Link>
                    </TableCell>
                    <TableCell className="text-right">{x.positions === null ? "—" : formatInt(x.positions)}</TableCell>
                    <TableCell>
                      <StageBadge label={x.stage} />
                    </TableCell>
                    <TableCell className="whitespace-normal">{x.recruitmentStatus ?? "—"}</TableCell>
                    <TableCell className="whitespace-normal">{x.placementStatus ?? "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <EmptyState bordered={false} className="py-8" title="No employer enquiries in this period" />
          )}
        </CardContent>
      </Card>
    </div>
  )
}

function HrExtras({ ctx, platform }: { ctx: Awaited<ReturnType<typeof reportContext>>; platform?: AdsPlatform }) {
  const m = ctx.engine
  const r = ctx.range
  const status = hrServiceStatus(m, r)
  const services = hrServicePerformance(m, r)
  const reasons = nonConversion(m, r, "hr_service")
  const due = m.followUpsDue(r, { type: "hr_service" })
  const over = m.followUpsOverdue(r, { type: "hr_service" })
  const sources = (platform ? [platform] : [...PLATFORMS]).map((p) => {
    const e = m.enquiries(r, { type: "hr_service", platform: p }).length
    const won = m.wonStage("hr_service")
    const c = won ? m.reached(r, won, { platform: p }).length : 0
    return { p, e, c }
  })
  return (
    <div className="grid gap-4 *:min-w-0 lg:grid-cols-2">
      <Card className="lg:col-span-2">
        <CardHeader>
          <CardTitle>Status overview</CardTitle>
          <CardDescription>
            {formatInt(status.enquiries)} enquiries in the period · {formatInt(status.converted)} converted (
            {formatPct(status.conversionRate)}) · {formatInt(status.followUpsDue)} follow-ups due · {formatInt(status.followUpsOverdue)}{" "}
            overdue · {formatInt(status.followUpsCompleted)} marked completed
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <div>
            <p className="mb-1 text-label font-medium">Consultation</p>
            <CountBadges rows={status.consultation} empty="None" />
          </div>
          <div>
            <p className="mb-1 text-label font-medium">Proposal / agreement</p>
            <CountBadges rows={status.proposalAgreement} empty="None" />
          </div>
          <div>
            <p className="mb-1 text-label font-medium">Follow-up</p>
            <CountBadges rows={status.followUpStatus} empty="None" />
          </div>
          <div>
            <p className="mb-1 text-label font-medium">Conversion</p>
            <CountBadges rows={status.conversion} empty="None" />
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Service-wise performance</CardTitle>
          <CardDescription>Enquiries, conversions and losses per HR service in the period</CardDescription>
        </CardHeader>
        <CardContent>
          {services.length ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Service</TableHead>
                  <TableHead className="text-right">Enquiries</TableHead>
                  <TableHead className="text-right">Converted</TableHead>
                  <TableHead className="text-right">Lost</TableHead>
                  <TableHead className="text-right">Open now</TableHead>
                  <TableHead className="text-right">Conversion</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {services.map((s) => (
                  <TableRow key={s.service}>
                    <TableCell className="font-medium whitespace-normal">{s.service}</TableCell>
                    <TableCell className="text-right">{formatInt(s.enquiries)}</TableCell>
                    <TableCell className="text-right">{formatInt(s.converted)}</TableCell>
                    <TableCell className="text-right">{formatInt(s.lost)}</TableCell>
                    <TableCell className="text-right">{formatInt(s.open)}</TableCell>
                    <TableCell className="text-right font-semibold">{formatPct(s.conversionRate)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <EmptyState
              bordered={false}
              className="py-8"
              title="No HR service activity in this period"
              description="Choose a longer period or import newer HR service enquiries."
            />
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Source-wise performance</CardTitle>
          <CardDescription>Enquiries and conversions by source</CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Ad platform</TableHead>
                <TableHead className="text-right">Enquiries</TableHead>
                <TableHead className="text-right">Converted</TableHead>
                <TableHead className="text-right">Conversion</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {sources.map((s) => (
                <TableRow key={s.p}>
                  <TableCell>
                    <Badge variant={s.p === "google" ? "secondary" : "outline"}>{PLATFORM_LABEL[s.p]}</Badge>
                  </TableCell>
                  <TableCell className="text-right">{formatInt(s.e)}</TableCell>
                  <TableCell className="text-right">{formatInt(s.c)}</TableCell>
                  <TableCell className="text-right font-semibold">{formatPct(pct(s.c, s.e))}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Non-conversion analysis</CardTitle>
          <CardDescription>Reasons for enquiries lost in the period</CardDescription>
        </CardHeader>
        <CardContent>
          {reasons.length ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Reason</TableHead>
                  <TableHead className="text-right">Enquiries</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {reasons.map((x) => (
                  <TableRow key={x.reason}>
                    <TableCell className="whitespace-normal">{x.reason}</TableCell>
                    <TableCell className="text-right font-medium">{formatInt(x.count)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <EmptyState bordered={false} className="py-8" title="No enquiries were lost in this period" />
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Follow-up report</CardTitle>
          <CardDescription>
            {due.length} due in the period · {over.length} overdue (latest data). On Hold leads are included; won and lost leads are not.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {over.length ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Employer</TableHead>
                  <TableHead>Follow-up</TableHead>
                  <TableHead>Follow-up status</TableHead>
                  <TableHead>Stage</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {over
                  .sort((a, b) => ((a.nextFollowUp ?? "") < (b.nextFollowUp ?? "") ? -1 : 1))
                  .slice(0, 8)
                  .map((l) => (
                    <TableRow key={l.id}>
                      <TableCell
                        className={cn(
                          "max-w-48 truncate font-medium",
                          l.nextFollowUp && overdueStrip(daysBetween(l.nextFollowUp, m.today)),
                        )}
                      >
                        {l.name}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        {formatDate(l.nextFollowUp)}
                        {l.nextFollowUp && <OverdueBadge className="ml-2" days={daysBetween(l.nextFollowUp, m.today)} />}
                      </TableCell>
                      <TableCell>{l.followUpStatus ?? "—"}</TableCell>
                      <TableCell>
                        <StageBadge label={m.currentStage(l)?.label ?? "?"} category={m.currentStage(l)?.category} />
                      </TableCell>
                    </TableRow>
                  ))}
              </TableBody>
            </Table>
          ) : (
            <EmptyState bordered={false} className="py-8" title="No overdue follow-ups" />
          )}
        </CardContent>
      </Card>
    </div>
  )
}
