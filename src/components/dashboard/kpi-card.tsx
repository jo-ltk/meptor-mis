import { HoverLink as Link } from "@/components/hover-link"
import type { LucideIcon } from "lucide-react"
import { DeltaPill } from "@/components/dashboard/delta-pill"
import { CountUp } from "@/components/fun/count-up"
import { Card } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

export type KpiTarget = {
  actual: number
  target: number
  /** Formats bar labels, e.g. (n) => formatMoney(n, "INR"). */
  format: (n: number) => string
  /** The share of the target that should be in by now (0-1): marked on the bar and named under it. */
  pace?: number
  /** The word beside the target amount (default "Target"). */
  name?: string
  /** Only the bar, for a card that already says the amounts. */
  barOnly?: boolean
}

export type KpiStat = { label: string; value: React.ReactNode }

/**
 * One business metric: label · value · one quiet line (change and what it is compared with) · optional target bar and footer.
 * With `href` the whole card is the link. Pass `value={null}` when there is no data: shows "—" and why (never a fake 0).
 */
export function KpiCard({
  label,
  value,
  meta,
  delta,
  invert,
  comparison,
  target,
  footer,
  href,
  roll,
  emptyText = "No data for this period",
  icon: Icon,
  hue = 195,
  className,
}: {
  label: string
  /** Pre-formatted value; null → "—". */
  value: React.ReactNode | null
  /** Top-right context: "This week", "Avg ₹3.9L". */
  meta?: React.ReactNode
  /** Percentage change vs the comparison period. */
  delta?: number | null
  invert?: boolean
  /** The context sentence, e.g. <><b>+₹32,600</b> vs September</>. */
  comparison?: React.ReactNode
  target?: KpiTarget | null
  footer?: KpiStat[]
  href?: string
  /** The figure rolls up once when the page is first loaded. */
  roll?: boolean
  /** Sub-line when `value` is null (default "No data for this period"). */
  emptyText?: React.ReactNode
  /** A mark for the figures of the first screen, on a tile of its own colour (`hue`, 0-360). */
  icon?: LucideIcon
  hue?: number
  className?: string
}) {
  const empty = value === null || value === undefined
  return (
    <Card
      style={Icon && ({ "--h": hue } as React.CSSProperties)}
      className={cn(
        "relative h-full gap-0",
        (href || Icon) && "card-press",
        href && "focus-within:border-ring",
        Icon && "tint-wash",
        className,
      )}
    >
      <div className="relative flex flex-1 flex-col px-4 sm:px-5 md:px-6">
        {/* The label keeps a readable width: a long `meta` moves to its own line instead of squeezing the label letter by letter. */}
        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
          <div className={cn("min-w-[min(100%,9rem)] flex-1", Icon && "flex items-center gap-3")}>
            {Icon && (
              <span aria-hidden className="tint-tile grid size-11 shrink-0 place-items-center rounded-full max-sm:size-8">
                <Icon className="size-5 max-sm:size-4" />
              </span>
            )}
            <h3 className={cn("min-w-0 text-caption font-medium wrap-break-word text-muted-foreground", meta && "pr-6 sm:pr-0")}>
              {href ? (
                <Link
                  href={href}
                  className="outline-none after:absolute after:-inset-x-0 after:-inset-y-(--card-spacing) after:rounded-xl focus-visible:after:ring-3 focus-visible:after:ring-ring/45"
                >
                  {label}
                </Link>
              ) : (
                label
              )}
            </h3>
          </div>
          {meta && (
            <div className="absolute top-0 right-4 z-10 flex max-w-full items-center gap-2 text-caption text-muted-foreground sm:static [&_b]:font-medium [&_b]:text-foreground">
              {meta}
            </div>
          )}
        </div>
        <p className="mt-2 sm:mt-3 text-kpi text-foreground tabular-nums">
          {empty ? "—" : typeof value === "string" ? <CountUp text={value} roll={roll} /> : value}
        </p>
        <p className="mt-1 flex flex-wrap items-center gap-x-1.5 text-caption text-muted-foreground [&_b]:font-medium [&_b]:text-foreground">
          {empty ? (
            emptyText
          ) : (
            <>
              <DeltaPill value={delta} invert={invert} label={`${label} change`} />
              {comparison && <span>{comparison}</span>}
            </>
          )}
        </p>

        {!empty && target && target.target > 0 && <TargetBar {...target} />}

        {!!footer?.length && (
          <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-1">
            {footer.slice(0, 3).map((s) => (
              <div key={s.label} className="flex min-w-0 items-baseline gap-1.5">
                <dt className="min-w-0 text-caption wrap-break-word text-muted-foreground">{s.label}</dt>
                <dd className="shrink-0 text-caption font-medium tabular-nums text-foreground">{s.value}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </Card>
  )
}

/** How much of the target is in: a filled bar, and a small mark where it should be by today. Said in text too. */
export function TargetBar({ actual, target, format, pace, name = "Target", barOnly = false }: KpiTarget) {
  const pct = target > 0 ? (actual / target) * 100 : 0
  const fill = Math.max(0, Math.min(100, pct))
  return (
    <div className={barOnly ? undefined : "mt-4"}>
      <div
        role="meter"
        aria-label="Progress to target"
        aria-valuemin={0}
        aria-valuemax={target}
        aria-valuenow={Math.min(actual, target)}
        aria-valuetext={`${format(actual)} of ${format(target)} target (${pct.toFixed(1)}%)`}
        className="relative h-2.5"
      >
        <div className="absolute inset-0 overflow-hidden rounded-full bg-secondary">
          <div className="absolute inset-y-0 left-0" style={{ width: `${fill}%` }}>
            <div className="target-fill size-full rounded-full bg-linear-to-r from-chart-1/60 to-chart-1" />
          </div>
        </div>
        {pace !== undefined && (
          <div
            aria-hidden
            className="absolute -inset-y-1 w-0.5 rounded-full bg-foreground/60"
            style={{ left: `calc(${pace * 100}% - 1px)` }}
          />
        )}
      </div>
      {!barOnly && (
        <div className="mt-2 flex items-center justify-between gap-2 text-caption text-muted-foreground tabular-nums">
          <span>{pct.toFixed(1)}%</span>
          <span>
            {name} {format(target)}
          </span>
        </div>
      )}
    </div>
  )
}

export function KpiCardSkeleton({ visual = false }: { visual?: boolean }) {
  return (
    <Card className="gap-0 px-4 sm:px-5" aria-hidden>
      <Skeleton className="h-4 w-28" />
      <Skeleton className="mt-2 h-8 w-32 md:h-9" />
      <Skeleton className="mt-1 h-4 w-36" />
      {visual && <Skeleton className="mt-4 h-2 w-full rounded-full" />}
    </Card>
  )
}
