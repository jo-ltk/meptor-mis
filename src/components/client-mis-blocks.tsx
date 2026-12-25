import { HoverLink as Link } from "@/components/hover-link"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatDate, formatMonth } from "@/lib/dates"
import { formatInt, formatMoney, formatPct, formatValue } from "@/lib/format"
import { parseAdsFilter, type AdsFilter, type ClientBlocks, type ComparisonRow } from "@/lib/reporting/client"

/** Server-rendered blocks shared by the Weekly and Monthly MIS of the recruitment client (all numbers come from `clientBlocks`). */

function Counts({ rows }: { rows: { label: string; count: number }[] }) {
  if (!rows.length) return <p className="text-body-sm text-muted-foreground">None in this period.</p>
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

function signed(row: ComparisonRow) {
  if (row.change === null) return "—"
  const sign = row.change > 0 ? "+" : row.change < 0 ? "−" : ""
  const abs = Math.abs(row.change)
  const v = row.fmt === "money" ? formatMoney(abs) : row.fmt === "pct" ? `${abs.toFixed(1)} pp` : formatInt(abs)
  return `${sign}${v}`
}

export function ComparisonBlock({
  rows,
  currentLabel,
  previousLabel,
}: {
  rows: ComparisonRow[]
  currentLabel: string
  previousLabel: string
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Compared with {previousLabel}</CardTitle>
        <CardDescription>
          Enquiries, conversions and income collected, {currentLabel} against {previousLabel}. Income is per currency and never combined.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Table stack>
          <TableHeader>
            <TableRow>
              <TableHead>Measure</TableHead>
              <TableHead className="text-right">{currentLabel}</TableHead>
              <TableHead className="text-right">{previousLabel}</TableHead>
              <TableHead className="text-right">Change</TableHead>
              <TableHead className="text-right">Change %</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.label}>
                <TableCell className={r.indent ? "pl-8 text-muted-foreground" : "font-medium"}>{r.label}</TableCell>
                <TableCell className="text-right font-semibold tabular-nums">{formatValue(r.current, r.fmt)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatValue(r.previous, r.fmt)}</TableCell>
                <TableCell className="text-right tabular-nums">{signed(r)}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {r.fmt === "pct" || r.changePct === null
                    ? "—"
                    : `${r.changePct > 0 ? "+" : r.changePct < 0 ? "−" : ""}${Math.abs(r.changePct).toFixed(1)}%`}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  )
}

export { parseAdsFilter }

type PaidPlatform = ClientBlocks["paid"]["platforms"][number]

function PlatformSection({ p, previousLabel }: { p: PaidPlatform; previousLabel: string }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{p.label}</CardTitle>
        <CardDescription>
          {formatInt(p.enquiries)} enquiries ({formatInt(p.previousEnquiries)} in {previousLabel}) · {formatInt(p.converted)} conversions ·{" "}
          {formatPct(p.conversionRate)} conversion. Stage-wise counts are leads that first reached the stage in the period.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="grid gap-4 *:min-w-0 lg:grid-cols-3">
          {p.types.map((t) => (
            <div key={t.type}>
              <h3 className="mb-1 text-label font-semibold">{t.label}</h3>
              <Table stack>
                <TableHeader>
                  <TableRow>
                    <TableHead>Stage</TableHead>
                    <TableHead className="text-right">Leads</TableHead>
                    <TableHead className="text-right">% of enquiries</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <TableRow className="font-semibold">
                    <TableCell>Total enquiries</TableCell>
                    <TableCell className="text-right tabular-nums">{formatInt(t.enquiries)}</TableCell>
                    <TableCell className="text-right tabular-nums">—</TableCell>
                  </TableRow>
                  {t.stages.map((s) => (
                    <TableRow key={s.key}>
                      <TableCell className="pl-6 whitespace-normal text-muted-foreground">{s.label}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatInt(s.total)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatPct(s.pctOfEnquiries === null ? null : Math.min(100, s.pctOfEnquiries))}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  )
}

/** Paid Ads: an overview card (total + one row per platform + Both / Google / Meta filter), then a separate section for Google Ads and for Meta Ads. `hrefFor` builds the filter link and keeps the period. */
export function PaidAdsBlock({
  paid,
  previousLabel,
  filter = null,
  hrefFor,
}: {
  paid: ClientBlocks["paid"]
  previousLabel: string
  filter?: AdsFilter
  hrefFor?: (ads: AdsFilter) => string
}) {
  const shown = filter ? paid.platforms.filter((p) => p.platform === filter) : paid.platforms
  const options: { value: AdsFilter; label: string }[] = [
    { value: null, label: "Both" },
    ...paid.platforms.map((p) => ({ value: p.platform as AdsFilter, label: p.label })),
  ]
  const totalConverted = shown.reduce((a, p) => a + p.converted, 0)
  const totalRated = shown.reduce((a, p) => a + p.ratedConverted, 0)
  const totalEnquiries = shown.reduce((a, p) => a + p.enquiries, 0)
  const totalPrevious = shown.reduce((a, p) => a + p.previousEnquiries, 0)
  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle>Paid Ads</CardTitle>
          <CardDescription>
            {formatInt(paid.paidEnquiries)} Paid Ads enquiries ({formatInt(paid.previousPaidEnquiries)} in {previousLabel}) ·{" "}
            {formatInt(paid.otherEnquiries)} from other sources.
          </CardDescription>
          {hrefFor && (
            <nav aria-label="Paid Ads platform" className="flex flex-wrap gap-2 pt-1">
              {options.map((o) => (
                <Link key={o.label} href={hrefFor(o.value)} scroll={false} aria-current={filter === o.value ? "true" : undefined}>
                  <Badge variant={filter === o.value ? "secondary" : "outline"}>{o.label}</Badge>
                </Link>
              ))}
            </nav>
          )}
        </CardHeader>
        <CardContent>
          <Table stack>
            <TableHeader>
              <TableRow>
                <TableHead>Platform</TableHead>
                <TableHead className="text-right">Enquiries</TableHead>
                <TableHead className="text-right">{previousLabel}</TableHead>
                <TableHead className="text-right">Conversions</TableHead>
                <TableHead className="text-right">Conversion</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((p) => (
                <TableRow key={p.platform}>
                  <TableCell className="font-medium">{p.label}</TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">{formatInt(p.enquiries)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatInt(p.previousEnquiries)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatInt(p.converted)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatPct(p.conversionRate)}</TableCell>
                </TableRow>
              ))}
              {!filter && (
                <TableRow className="font-semibold">
                  <TableCell>Total Paid Ads</TableCell>
                  <TableCell className="text-right tabular-nums">{formatInt(totalEnquiries)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatInt(totalPrevious)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatInt(totalConverted)}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatPct(totalEnquiries ? (totalRated / totalEnquiries) * 100 : null)}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      {shown.map((p) => (
        <PlatformSection key={p.platform} p={p} previousLabel={previousLabel} />
      ))}
    </div>
  )
}

export function EmployerHrBlock({ employers, hr }: { employers: ClientBlocks["employers"]; hr: ClientBlocks["hr"] }) {
  return (
    <div className="grid gap-4 *:min-w-0 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle>Employer leads summary</CardTitle>
          <CardDescription>
            {formatInt(employers.enquiries)} enquiries · <b>{formatInt(employers.positionsRequired)}</b> positions required ·{" "}
            {formatInt(employers.placements)} placements in the period
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div>
            <p className="mb-1 text-label font-medium">Recruitment status</p>
            <Counts rows={employers.recruitmentStatus} />
          </div>
          <div>
            <p className="mb-1 text-label font-medium">Placement status</p>
            <Counts rows={employers.placementStatus} />
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>HR services summary and follow-ups</CardTitle>
          <CardDescription>
            {formatInt(hr.enquiries)} enquiries · {formatInt(hr.converted)} converted ({formatPct(hr.conversionRate)}) · follow-ups:{" "}
            {formatInt(hr.followUpsDue)} due, {formatInt(hr.followUpsOverdue)} overdue (latest data), {formatInt(hr.followUpsCompleted)}{" "}
            marked completed
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div>
            <p className="mb-1 text-label font-medium">Consultation</p>
            <Counts rows={hr.consultation} />
          </div>
          <div>
            <p className="mb-1 text-label font-medium">Proposal / agreement</p>
            <Counts rows={hr.proposalAgreement} />
          </div>
          <div>
            <p className="mb-1 text-label font-medium">Follow-up status</p>
            <Counts rows={hr.followUpStatus} />
          </div>
          {hr.followUps.length > 0 && (
            <Table stack>
              <TableHeader>
                <TableRow>
                  <TableHead>Employer</TableHead>
                  <TableHead>Follow-up</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {hr.followUps.slice(0, 8).map((f) => (
                  <TableRow key={f.id}>
                    <TableCell className="max-w-44 truncate font-medium">
                      <Link href={`/dashboard/hr-services?scope=all&lead=${f.id}`} className="hover:underline">
                        {f.name}
                      </Link>
                    </TableCell>
                    <TableCell className={f.overdue ? "whitespace-nowrap text-destructive" : "whitespace-nowrap"}>
                      {formatDate(f.followUpDate)}
                      {f.overdue && " (overdue)"}
                    </TableCell>
                    <TableCell>{f.status ?? "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

export function ShortfallBlock({ targets }: { targets: ClientBlocks["targets"] }) {
  const rows = targets.filter((t) => t.shortfall > 0 && t.closed)
  return (
    <Card>
      <CardHeader>
        <CardTitle>Reasons for target shortfall</CardTitle>
        <CardDescription>
          Targets of finished periods that were not reached, with the reason and suggestion your team recorded. Add or change them on Income
          Generation.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {rows.length ? (
          <Table stack>
            <TableHeader>
              <TableRow>
                <TableHead>Period</TableHead>
                <TableHead>Income type</TableHead>
                <TableHead className="text-right">Target</TableHead>
                <TableHead className="text-right">Collected</TableHead>
                <TableHead className="text-right">Shortfall</TableHead>
                <TableHead>Reason</TableHead>
                <TableHead>Suggestion</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((t) => (
                <TableRow key={`${t.periodType}-${t.periodStart}-${t.incomeType}-${t.currency}`}>
                  <TableCell className="whitespace-nowrap">
                    {t.periodType === "month" ? formatMonth(t.periodStart) : `${t.periodType} from ${formatDate(t.periodStart)}`}
                  </TableCell>
                  <TableCell>{t.incomeLabel}</TableCell>
                  <TableCell className="text-right">{formatMoney(t.target, t.currency)}</TableCell>
                  <TableCell className="text-right">{formatMoney(t.collected, t.currency)}</TableCell>
                  <TableCell className="text-right font-semibold">{formatMoney(t.shortfall, t.currency)}</TableCell>
                  <TableCell className="max-w-64 whitespace-normal">
                    {t.reason ?? <span className="text-muted-foreground">Not recorded</span>}
                  </TableCell>
                  <TableCell className="max-w-64 whitespace-normal">{t.suggestion ?? "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <p className="text-body-sm text-muted-foreground">No finished target period in this month fell short, or no target is set.</p>
        )}
      </CardContent>
    </Card>
  )
}

export function ConsultantBlock({ consultants }: { consultants: ClientBlocks["consultants"] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>HR service consultants: budget and feedback</CardTitle>
        <CardDescription>
          Income collected on HR-service income assigned to each consultant, against the budget entered for the month. An empty budget means
          none was set.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {consultants.length ? (
          <Table stack>
            <TableHeader>
              <TableRow>
                <TableHead>Consultant</TableHead>
                <TableHead className="text-right">Income collected</TableHead>
                <TableHead className="text-right">Budget</TableHead>
                <TableHead className="text-right">Income vs budget</TableHead>
                <TableHead>Feedback</TableHead>
                <TableHead>Suggestions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {consultants.map((c) => (
                <TableRow key={`${c.consultantId}-${c.currency}`}>
                  <TableCell className="font-medium">{c.consultant}</TableCell>
                  <TableCell className="text-right">{formatMoney(c.collected, c.currency)}</TableCell>
                  <TableCell className="text-right">
                    {c.budget === null ? <span className="text-muted-foreground">Not set</span> : formatMoney(c.budget, c.currency)}
                  </TableCell>
                  <TableCell className="text-right">{c.budgetUsedPct === null ? "—" : formatPct(c.budgetUsedPct)}</TableCell>
                  <TableCell className="max-w-64 whitespace-normal">{c.feedback.join(" · ") || "—"}</TableCell>
                  <TableCell className="max-w-64 whitespace-normal">{c.suggestions.join(" · ") || "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <p className="text-body-sm text-muted-foreground">No consultant budget, feedback or assigned HR-service income in this month.</p>
        )}
      </CardContent>
    </Card>
  )
}
