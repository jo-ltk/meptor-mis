import Link from "next/link"
import { CircleCheckIcon, DownloadIcon, InfoIcon, UsersIcon } from "lucide-react"
import { KpiCard } from "@/components/dashboard/kpi-card"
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
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { daysBetween, formatDate, formatRangeShort, inRange } from "@/lib/dates"
import { moduleForLeadType, partForLeadType } from "@/lib/modules/registry"
import { requireModulePage, requirePartPage } from "@/lib/session"
import { LEAD_TYPE_LABEL, PAID_PLATFORM_LABEL, PLATFORM_LABEL, PLATFORMS, type LeadType, type Platform } from "@/lib/domain"
import { formatInt, formatPct } from "@/lib/format"
import { reportContext } from "@/lib/page-context"
import { first, PRESETS, type SearchParams } from "@/lib/period"
import { pageInMemory } from "@/lib/pagination"
import { pct } from "@/lib/reporting/engine"
import { employerPerformance, hrServiceStatus } from "@/lib/reporting/client"
import { basisNote, bucketRanges, funnel, hrServicePerformance, nonConversion } from "@/lib/reporting/reports"
import { LeadModuleCharts } from "./lead-module-charts"
import { BdCursorPager } from "@/components/business-development/shared"
import { LeadsTable, type LeadRow } from "./leads-table"
import { LeadSearchBox, LeadSearchScope } from "./lead-search"
import { cvAutofillAvailability } from "@/lib/cv-autofill/service"
import { and, desc, eq, isNotNull, isNull, sql } from "drizzle-orm"
import * as s from "@/db/schema"
import { emailKeySql, phoneKeySql } from "@/lib/contact-keys"
import { contactSearchKeys } from "@/lib/contact-search"
import { withActiveOrganisationContextForRender } from "@/lib/organisation-context"
import { requireCurrentOrgId } from "@/db/rls"

/** One page of the lead list: the server pages and the table shows the same 50 rows, so there is one truthful pager. */
const LEAD_PAGE_SIZE = 50

/**
 * Leads whose phone or e-mail equals the searched contact (same keys as the duplicate check, so the 0054 expression indexes
 * are used). The reporting history does not carry contact details, so this is the only way a phone/e-mail search can match.
 */
async function contactMatches(
  user: { id: string; activeOrganisationId?: string | null },
  type: LeadType,
  search: string,
): Promise<Set<string>> {
  const { email, phone } = contactSearchKeys(search)
  if (!email && !phone) return new Set()
  const rows = await withActiveOrganisationContextForRender(user.id, user.activeOrganisationId ?? null, (tx) =>
    tx
      .select({ id: s.leads.id })
      .from(s.leads)
      .where(
        and(
          eq(s.leads.organisationId, requireCurrentOrgId()),
          eq(s.leads.leadType, type),
          isNull(s.leads.archivedAt),
          email ? sql`${emailKeySql(s.leads.email)} = ${email}` : sql`${phoneKeySql(s.leads.phone)} = ${phone}`,
        ),
      ),
  )
  return new Set(rows.map((r) => r.id))
}

/**
 * Archived leads matching a search. Global search (⌘K) lands here with ?q=, and an archived
 * candidate/employer simply vanished (or resurfaced unlabelled from a stale payload) — staff
 * could not tell whether the record existed. Search returns them under their own "Archived matches" heading: they are
 * not part of the list, its count, the KPIs or the assistant's figures.
 */
const ARCHIVED_MATCH_LIMIT = 50
async function archivedMatches(user: { id: string; activeOrganisationId?: string | null }, type: LeadType, search: string) {
  const like = `%${search.replace(/[\\%_]/g, "\\$&")}%`
  return withActiveOrganisationContextForRender(user.id, user.activeOrganisationId ?? null, (tx) =>
    tx
      .select({
        id: s.leads.id,
        externalId: s.leads.externalId,
        name: s.leads.name,
        enquiryDate: s.leads.enquiryDate,
        platform: s.leads.platform,
        sourceRaw: s.leads.sourceRaw,
        stageId: s.leads.stageId,
        assignedTo: s.leads.assignedTo,
        location: s.leads.location,
        jobRole: s.leads.jobRole,
        positionsRequired: s.leads.positionsRequired,
      })
      .from(s.leads)
      .where(
        and(
          eq(s.leads.organisationId, requireCurrentOrgId()),
          eq(s.leads.leadType, type),
          isNotNull(s.leads.archivedAt),
          sql`(lower(${s.leads.name}) LIKE ${like} OR lower(coalesce(${s.leads.externalId}, '')) LIKE ${like}
            OR lower(coalesce(${s.leads.location}, '')) LIKE ${like} OR lower(coalesce(${s.leads.assignedTo}, '')) LIKE ${like}
            OR lower(coalesce(${s.leads.jobRole}, '')) LIKE ${like})`,
        ),
      )
      .orderBy(desc(s.leads.archivedAt), desc(s.leads.id))
      .limit(ARCHIVED_MATCH_LIMIT + 1),
  )
}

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

type AdsPlatform = Exclude<Platform, "other">

/**
 * One lead list + analytics page. Without `platform` it covers every source (Google, Meta and Other side by side).
 * With `platform` ("meta" | "google") the engine itself only receives that platform's leads, so every count, rate,
 * chart, filter and export on the page belongs to that ad platform alone; nothing of the other platform or of Other
 * can leak in. `intro` renders under the hero (the Ads pages put their lead-type tabs there).
 */
export async function LeadModule({
  type,
  searchParams,
  path,
  platform,
  intro,
}: {
  type: LeadType
  searchParams: Promise<SearchParams>
  path: string
  platform?: AdsPlatform
  intro?: React.ReactNode
}) {
  // The Ads pages reuse this view for their own platform and stay available; the lead pages belong to their module.
  if (!platform) {
    const part = partForLeadType(type)
    await Promise.all([requireModulePage(moduleForLeadType(type)!), ...(part ? [requirePartPage(part)] : [])])
  }
  // Only this lead type's leads and history; no income, payments or targets (nothing on this page uses money).
  const ctx = await reportContext(searchParams, { platform, leadTypes: [type], money: false })
  // CV auto-fill in the candidate edit popup: only for people who may add candidates (the extract endpoint checks again).
  const cvAutofill = type === "candidate" && ctx.canImport ? cvAutofillAvailability() : undefined
  const m = ctx.engine
  const r = ctx.range
  const meta = META[type]
  const f = funnel(m, r, type, { platform })
  const won = m.wonStage(type)
  const wonCount = won ? m.reached(r, won).length : 0
  const scope = first(ctx.sp.scope) === "all" ? "all" : "period"
  const overdue = new Set(m.followUpsOverdue(r, { type }).map((l) => l.id))

  const leads = m.leadsOf({ type }).filter((l) => scope === "all" || inRange(l.enquiryDate, r))
  const extra1Of = (l: (typeof leads)[number]) =>
    type === "candidate" ? (l.jobRole ?? null) : type === "employer" ? l.positionsRequired : l.serviceType

  // The table is keyset-paged (newest first, id tiebreaker) and searched on the server, so the page payload stays bounded.
  // Text fields match as "contains" (case-insensitive); a phone number or e-mail matches the stored contact exactly.
  // Search and paging run over the leads themselves; only the 50 shown rows are mapped to table rows (mapping
  // every candidate first was part of why this list felt slow with thousands of records).
  const search = (first(ctx.sp.q) ?? "").trim().toLowerCase()
  const byContact = search ? await contactMatches(ctx.user, type, search) : new Set<string>()
  const matching = search
    ? leads.filter(
        (l) =>
          byContact.has(l.id) ||
          [l.name, l.externalId, m.currentStage(l)?.label, l.sourceName, l.assignedTo, l.location, extra1Of(l)].some((v) =>
            String(v ?? "")
              .toLowerCase()
              .includes(search),
          ),
      )
    : leads
  const leadPage = pageInMemory(
    matching,
    first(ctx.sp.lcursor),
    LEAD_PAGE_SIZE,
    (x) => x.enquiryDate,
    (x) => x.id,
  )
  const rows: LeadRow[] = leadPage.rows.map((l) => {
    const st = m.currentStage(l)
    return {
      id: l.id,
      externalId: l.externalId,
      name: l.name,
      enquiryDate: l.enquiryDate,
      platform: PLATFORM_LABEL[l.platform],
      source: l.sourceName,
      stage: st?.label ?? "?",
      stageCategory: st?.category ?? "open",
      assignedTo: l.assignedTo,
      location: l.location,
      nextFollowUp: l.nextFollowUp,
      overdue: overdue.has(l.id),
      overdueDays: overdue.has(l.id) && l.nextFollowUp ? daysBetween(l.nextFollowUp, m.today) : null,
      extra1: extra1Of(l),
      extra2: type === "hr_service" ? l.conversionStatus : null,
    }
  })

  const archivedRows: LeadRow[] = []
  if (search) {
    for (const l of await archivedMatches(ctx.user, type, search)) {
      const st = m.stageById.get(l.stageId)
      archivedRows.push({
        id: l.id,
        externalId: l.externalId,
        name: l.name,
        enquiryDate: l.enquiryDate,
        platform: PLATFORM_LABEL[l.platform as Platform] ?? l.platform,
        source: l.sourceRaw,
        stage: st?.label ?? "?",
        stageCategory: st?.category ?? "open",
        assignedTo: l.assignedTo,
        location: l.location,
        nextFollowUp: null,
        overdue: false,
        overdueDays: null,
        extra1: type === "candidate" ? l.jobRole : type === "employer" ? l.positionsRequired : null,
        extra2: null,
        archived: true,
      })
    }
  }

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
  const importHref = platform ? `/dashboard/imports?platform=${platform}` : "/dashboard/imports"
  const distribution = m.stageDistribution(type).map((d) => ({ label: d.stage.label, count: d.count }))
  const hasAny = m.leadsOf({ type }).length > 0
  const q = (extra: Record<string, string>) => {
    const p = new URLSearchParams()
    // Scope tabs change the filtered list, so the old list's paging cursor must not carry over (it landed
    // on an empty/wrong page of the new scope with a mismatched "Showing …" label).
    for (const [k, v] of Object.entries(ctx.sp)) if (typeof v === "string" && k !== "lcursor") p.set(k, v)
    for (const [k, v] of Object.entries(extra)) p.set(k, v)
    return `${path}?${p}`
  }

  const periodName = formatRangeShort(r)
  const periodLabel = PRESETS.find((p) => p.value === ctx.preset)?.label ?? "Custom dates"
  const total = f.enquiries.total
  // "All" lists every enquiry while the figures above count one period: say so, or 4 listed next to a KPI of 3 reads as stale.
  const outsidePeriod = scope === "all" ? leads.filter((l) => !inRange(l.enquiryDate, r)).length : 0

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
          <div className="flex flex-wrap gap-2 max-md:basis-full max-md:*:h-10 max-md:*:min-w-0 max-md:*:flex-1 max-md:*:justify-center">
            {type === "candidate" && ctx.canImport && (
              <Button nativeButton={false} size="lg" variant="outline" render={<Link href="/dashboard/candidates/new" />}>
                Add candidate
              </Button>
            )}
            {type !== "candidate" && ctx.canImport && (
              <Button nativeButton={false} size="lg" variant="outline" render={<Link href={`/dashboard/leads/new?type=${type}`} />}>
                {type === "employer" ? "Add employer" : "Add HR service"}
              </Button>
            )}
            {platform && ctx.canImport && (
              <Button nativeButton={false} size="lg" variant="outline" render={<Link href={importHref} />}>
                Import Excel
              </Button>
            )}
            {ctx.canExport && hasAny && (
              <Button
                nativeButton={false}
                size="lg"
                render={<a href={`/api/exports/leads?type=${type}${platform ? `&platform=${platform}` : ""}&format=xlsx`} />}
              >
                <DownloadIcon />
                Export Excel
              </Button>
            )}
          </div>
        }
      />
      {intro}
      {!hasAny ? (
        <NoDataEmpty canImport={ctx.canImport} what={adsLabel ? `${adsLabel} ${meta.plural}` : meta.plural} />
      ) : (
        <>
          <p className="-mb-2 max-w-4xl text-body-sm text-muted-foreground">{adsLabel ? meta.description.replace("Google, Meta and other sources", adsLabel) : meta.description}</p>
          {platform ? (
            <section aria-label="Key figures" className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
              <KpiCard
                label={`${adsLabel} enquiries`}
                icon={UsersIcon}
                value={formatInt(total)}
                comparison={<>Enquiries dated {periodName}</>}
              />
              <KpiCard
                label={won ? `${won.label} in period` : "Conversions"}
                icon={CircleCheckIcon}
                value={formatInt(wonCount)}
                comparison={<>Reached the final stage</>}
              />
              <KpiCard
                label="Conversion rate"
                value={formatPct(pct(wonCount, total))}
                comparison={<>Conversions ÷ enquiries, {adsLabel} only</>}
                footer={[
                  { label: "Lost", value: formatInt(f.lost) },
                  { label: "Open now", value: formatInt(f.open) },
                ]}
              />
              <KpiCard label="Overdue follow-ups" value={formatInt(overdue.size)} comparison={<>{adsLabel} leads, latest data</>} />
            </section>
          ) : (
            <section aria-label="Key figures" className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
              <KpiCard label="Total enquiries" icon={UsersIcon} value={formatInt(total)} comparison={<>Enquiries dated {periodName}</>} />
              <KpiCard
                label="Google Ads enquiries"
                value={formatInt(f.enquiries.google)}
                comparison={
                  <>
                    <b>{formatPct(pct(f.enquiries.google, total))}</b> of enquiries
                  </>
                }
              />
              <KpiCard
                label="Meta Ads enquiries"
                value={formatInt(f.enquiries.meta)}
                comparison={
                  <>
                    <b>{formatPct(pct(f.enquiries.meta, total))}</b> of enquiries
                  </>
                }
              />
              <KpiCard
                label={won ? `${won.label} in period` : "Conversions"}
                icon={CircleCheckIcon}
                value={formatInt(wonCount)}
                comparison={
                  <>
                    <b>{formatPct(pct(wonCount, total))}</b> conversion
                  </>
                }
                footer={[
                  { label: "Lost", value: formatInt(f.lost) },
                  { label: "Open now", value: formatInt(f.open) },
                ]}
              />
            </section>
          )}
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
          {type === "employer" && <EmployerExtras ctx={ctx} path={path} ads={Boolean(platform)} />}
          {type === "hr_service" && <HrExtras ctx={ctx} platform={platform} />}
          <Card>
            <CardHeader className="max-sm:grid-cols-1!">
              <CardTitle className="text-section-title">{meta.title}</CardTitle>
              <CardDescription>
                Select a name to see its details and stage history.
                {outsidePeriod > 0 &&
                  ` ${formatInt(outsidePeriod)} ${outsidePeriod === 1 ? "enquiry" : "enquiries"} outside ${periodName} ${outsidePeriod === 1 ? "is" : "are"} listed here but not counted in the figures above.`}
              </CardDescription>
              <CardAction className="max-sm:col-start-1 max-sm:row-span-1 max-sm:row-start-auto max-sm:mt-2 max-sm:justify-self-start">
                <Tabs value={scope}>
                  <TabsList aria-label="Which leads to list">
                    <TabsTrigger nativeButton={false} value="period" render={<Link href={q({ scope: "period" })} />}>
                      Enquired in period
                    </TabsTrigger>
                    <TabsTrigger nativeButton={false} value="all" render={<Link href={q({ scope: "all" })} />}>
                      All
                    </TabsTrigger>
                  </TabsList>
                </Tabs>
              </CardAction>
            </CardHeader>
            <CardContent>
              {/* `?q=` (navbar search) pre-fills the table search; the key resets it when a new search arrives. */}
              <LeadSearchScope initial={first(ctx.sp.q) ?? ""}>
                <div className="mb-3">
                  <LeadSearchBox
                    className="h-9 w-full max-w-sm rounded-md border border-input bg-background px-3 text-sm"
                    aria-label="Search records"
                    placeholder="Search name, ID, phone, email, stage…"
                    defaultValue={first(ctx.sp.q) ?? ""}
                  />
                </div>
                <LeadsTable
                  key={`${first(ctx.sp.q) ?? ""}|${first(ctx.sp.lcursor) ?? ""}`}
                  data={rows}
                  type={type}
                  focusLeadId={first(ctx.sp.lead)}
                  canEdit={ctx.canImport}
                  canArchive={ctx.canArchive}
                  cvAutofill={cvAutofill}
                  search={search}
                  pageSize={LEAD_PAGE_SIZE}
                />
              </LeadSearchScope>
              <BdCursorPager
                total={leadPage.total}
                start={leadPage.offset}
                shown={rows.length}
                prevCursor={leadPage.prevCursor}
                nextCursor={leadPage.nextCursor}
                params={ctx.sp as Record<string, string | string[] | undefined>}
                path={path}
                cursorParam="lcursor"
              />
              {archivedRows.length > 0 && (
                <section aria-label="Archived matches" className="mt-6 border-t border-border pt-4">
                  <h3 className="text-label font-semibold">Archived matches</h3>
                  <p className="mb-3 text-caption text-muted-foreground">
                    {archivedRows.length > ARCHIVED_MATCH_LIMIT
                      ? `The ${ARCHIVED_MATCH_LIMIT} most recently archived matches. Refine the search to see others.`
                      : "Not in the list, counts or reports."}{" "}
                    An administrator can restore them from Archived records.
                  </p>
                  <LeadsTable
                    key={`archived|${search}`}
                    data={archivedRows.slice(0, ARCHIVED_MATCH_LIMIT)}
                    type={type}
                    search={search}
                    pageSize={ARCHIVED_MATCH_LIMIT}
                  />
                </section>
              )}
            </CardContent>
          </Card>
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
function EmployerExtras({ ctx, path, ads }: { ctx: Awaited<ReturnType<typeof reportContext>>; path: string; ads: boolean }) {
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
                      <Link href={`${path}?${ads ? "tab=employer&" : ""}scope=all&lead=${x.id}`} className="hover:underline">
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
