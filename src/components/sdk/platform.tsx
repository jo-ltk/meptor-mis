import { DeltaPill } from "@/components/dashboard/delta-pill"
import { chartColor, SERIES } from "@/components/dashboard/chart-colors"
import type { Platform } from "@/lib/domain"
import { formatInt, formatPct, formatValue, pctChange } from "@/lib/format"
import type { PlatformFigures, PlatformRow, PlatformSummary, ReportSection } from "@/lib/reporting/reports"
import { cn } from "@/lib/utils"
import { Panel } from "./surface"
import { Table, TBody, Td, Th, THead, Tr } from "./table"

/**
 * Google and Meta are the centre of the MIS. One colour, order and label per platform on every screen:
 * Google = chart-1, Meta = chart-2, Other = chart-4 (grey, always last and visually quieter).
 */
export const PLATFORM_ORDER: Platform[] = ["google", "meta", "other"]
export const platformColor = (p: Platform) => chartColor(SERIES[p])

export function PlatformDot({ platform, className }: { platform: Platform; className?: string }) {
  return <span aria-hidden className={cn("inline-block size-2.5 shrink-0 rounded-full", className)} style={{ background: platformColor(platform) }} />
}

export function PlatformLabel({ platform, label, className }: { platform: Platform; label: string; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2", platform === "other" && "text-muted-foreground", className)}>
      <PlatformDot platform={platform} />
      {label}
    </span>
  )
}

type Noun = "week" | "month" | "period"
const LAST: Record<Noun, string> = { week: "last week", month: "last month", period: "the previous period" }

function Compared({ value, previous, noun }: { value: number; previous: number; noun: Noun }) {
  return (
    <span className="flex flex-wrap items-center gap-2 text-caption text-muted-foreground">
      <DeltaPill value={pctChange(value, previous)} />
      <span>
        {formatInt(previous)} {LAST[noun]}
      </span>
    </span>
  )
}

function PlatformCard({ label, platform, f, noun, quiet = false }: { label: string; platform?: Platform; f: PlatformFigures; noun: Noun; quiet?: boolean }) {
  return (
    // Every card is white; "quiet" (Other, All sources) only softens the heading and value size, never the background.
    <article className="flex min-w-0 flex-col gap-2.5 rounded-xl border bg-card p-4 shadow-card sm:gap-3 sm:p-5">
      <h3 className={cn("text-label font-semibold", quiet ? "text-muted-foreground" : "text-foreground")}>{platform ? <PlatformLabel platform={platform} label={label} /> : label}</h3>
      <div className="grid gap-1">
        <p className={cn("tabular-nums", quiet ? "text-kpi-sm" : "text-kpi")}>
          {formatInt(f.enquiries.value)}
          <span className="ml-2 text-body-sm font-normal text-muted-foreground max-sm:mt-0.5 max-sm:ml-0 max-sm:block">enquiries</span>
        </p>
        <Compared value={f.enquiries.value} previous={f.enquiries.previous} noun={noun} />
      </div>
      <dl className="mt-auto grid gap-2.5 border-t pt-3 text-sm sm:grid-cols-2 sm:gap-3">
        <div className="grid gap-0.5">
          <dt className="text-caption text-muted-foreground">Converted</dt>
          <dd className="font-semibold tabular-nums">
            {formatInt(f.converted.value)} <span className="font-normal text-muted-foreground max-sm:block">({formatInt(f.converted.previous)} {LAST[noun]})</span>
          </dd>
        </div>
        <div className="grid gap-0.5">
          <dt className="text-caption text-muted-foreground">Conversion rate</dt>
          <dd className="font-semibold tabular-nums">{f.conversionRate.value === null ? "—" : formatPct(f.conversionRate.value)}</dd>
        </div>
        {f.overdueFollowUps > 0 && (
          <div className="col-span-full text-caption font-medium text-destructive">
            {formatInt(f.overdueFollowUps)} overdue follow-up{f.overdueFollowUps === 1 ? "" : "s"}
          </div>
        )}
      </dl>
    </article>
  )
}

/** Google vs Meta headline: the first thing on every MIS screen. Other and the total sit beside it, quieter. */
export function PlatformHeadline({ summary, noun }: { summary: PlatformSummary; noun: Noun }) {
  const by = Object.fromEntries(summary.platforms.map((p) => [p.platform, p])) as Record<Platform, PlatformSummary["platforms"][number]>
  return (
    <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1.15fr)_minmax(0,0.85fr)_minmax(0,0.85fr)]">
      <PlatformCard platform="google" label={by.google.label} f={by.google} noun={noun} />
      <PlatformCard platform="meta" label={by.meta.label} f={by.meta} noun={noun} />
      <PlatformCard platform="other" label="Other sources" f={by.other} noun={noun} quiet />
      <PlatformCard label="All sources" f={summary.total} noun={noun} quiet />
    </div>
  )
}

/** Splits "C2. HR service enquiries" into a plain title and the sheet code. */
export function splitSheetTitle(title: string): { code?: string; title: string } {
  const m = /^([A-Z]\d?)\.\s+(.*)$/.exec(title)
  return m ? { code: m[1], title: m[2] } : { title }
}

/** A weekly MIS section with Google | Meta | Other | Total columns (Other muted). Plain sections show one value. */
export function PlatformSectionTable({ section, title, description, className }: { section: ReportSection; title?: string; description?: React.ReactNode; className?: string }) {
  const platform = section.kind === "platform"
  const split = splitSheetTitle(section.title)
  return (
    <Panel title={title ?? split.title} code={split.code} description={description ?? section.note} className={cn("break-inside-avoid", className)}>
      {platform && (
        <ul aria-hidden className="-mt-1 mb-3 flex flex-wrap gap-x-4 gap-y-1 text-caption text-muted-foreground sm:hidden">
          {PLATFORM_ORDER.map((p) => (
            <li key={p} className="inline-flex items-center gap-1.5">
              <PlatformDot platform={p} className="size-2" />
              {p === "google" ? "Google" : p === "meta" ? "Meta" : "Other"}
            </li>
          ))}
        </ul>
      )}
      <Table>
        <THead>
          <Tr>
            <Th>Metric</Th>
            {platform &&
              PLATFORM_ORDER.map((p) => (
                <Th key={p} numeric>
                  <span className="inline-flex items-center gap-1.5">
                    <PlatformDot platform={p} className="size-2.5 sm:size-2" />
                    <span className="sr-only sm:not-sr-only">{p === "google" ? "Google" : p === "meta" ? "Meta" : "Other"}</span>
                  </span>
                </Th>
              ))}
            <Th numeric>{platform ? "Total" : "Value"}</Th>
          </Tr>
        </THead>
        <TBody>
          {section.rows.map((r: PlatformRow, i) => (
            <Tr key={i}>
              <Td className={r.indent ? "pl-5 whitespace-normal text-muted-foreground sm:pl-8" : "font-medium whitespace-normal"}>{r.label}</Td>
              {platform && (
                <>
                  <Td numeric className="font-medium">{formatValue(r.google, r.fmt)}</Td>
                  <Td numeric className="font-medium">{formatValue(r.meta, r.fmt)}</Td>
                  <Td numeric className="text-muted-foreground">{formatValue(r.other, r.fmt)}</Td>
                </>
              )}
              <Td numeric className="font-semibold">{formatValue(r.total, r.fmt)}</Td>
            </Tr>
          ))}
        </TBody>
      </Table>
    </Panel>
  )
}
