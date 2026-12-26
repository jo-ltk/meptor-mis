import { HoverLink as Link } from "@/components/hover-link"
import { ArrowUpRightIcon } from "lucide-react"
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
  /** Phones: only the bar, for a card that already says the amounts. */
  phoneBarOnly?: boolean
}

export type KpiStat = { label: string; value: React.ReactNode }

/**
 * One business metric: eyebrow (icon chip + label) · value · delta pill · comparison sentence ·
 * optional target bar (hatched remainder, gold target mark) · optional 3-stat footer.
 * Pass `value={null}` when there is no data: shows "—" and "No data for this period" (never a fake 0).
 */
export function KpiCard({
  label,
  icon: Icon,
  value,
  meta,
  delta,
  invert,
  comparison,
  target,
  footer,
  footerInset,
  href,
  emptyText = "No data for this period",
  className,
}: {
  label: string
  icon?: React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>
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
  /** Put the footer stats on a muted inset panel (use when the card also has a visual). */
  footerInset?: boolean
  href?: string
  /** Sub-line when `value` is null (default "No data for this period"). */
  emptyText?: React.ReactNode
  className?: string
}) {
  const empty = value === null || value === undefined
  return (
    // Narrow cards (< 200px, i.e. the two-up grid on phones) render as a compact stat tile via the @kpi container query:
    // label + small icon chip (or the actions) on top, a large value, the context line, and any footer stats in an inset
    // panel pinned to the bottom so the tiles in one row end together. Wider cards (tablet / desktop) are unchanged.
    // Under 132px (three across on a phone) only the label and the number are left.
    <Card className={cn("@container/kpi h-full gap-0 px-0 max-sm:[--card-spacing:--spacing(3.5)]", className)}>
      <div className="relative flex flex-1 flex-col px-3.5 @max-[132px]/kpi:px-2.5 @[200px]/kpi:px-5">
        {/* The label keeps a readable width: a long `meta` moves to its own line instead of squeezing the label letter by letter. */}
        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
          <div className="flex min-w-[min(100%,9rem)] flex-1 items-center gap-2">
            {Icon && (
              <span className="hidden size-6 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground @[200px]/kpi:flex">
                <Icon aria-hidden className="size-3.5" />
              </span>
            )}
            <h3
              className={cn(
                // Never cut: "Candidate en…" said nothing. A long label wraps.
                "min-w-0 text-caption font-medium wrap-break-word text-muted-foreground @max-[132px]/kpi:text-body-sm @[200px]/kpi:text-label @[200px]/kpi:font-normal",
                meta || href ? "pr-12 @[200px]/kpi:pr-0" : Icon && "pr-8 @[200px]/kpi:pr-0",
              )}
            >
              {label}
            </h3>
          </div>
          <div className="absolute top-0 right-3.5 flex max-w-full items-center gap-2 @[200px]/kpi:static">
            {meta && <span className="min-w-0 text-caption text-muted-foreground [&_b]:font-semibold [&_b]:text-foreground">{meta}</span>}
            {href && (
              <Link
                href={href}
                aria-label={`Open ${label}`}
                className="relative -m-1 shrink-0 rounded-full p-1 text-muted-foreground transition-colors max-sm:after:absolute max-sm:after:-inset-2.5 hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <ArrowUpRightIcon className="size-4" />
              </Link>
            )}
            {/* Compact tiles without actions show the icon top-right instead of beside the label. */}
            {Icon && !meta && !href && (
              <span
                aria-hidden
                className="-mt-0.5 flex size-6 items-center justify-center rounded-full bg-primary/10 text-primary @[200px]/kpi:hidden"
              >
                <Icon className="size-3.5" />
              </span>
            )}
          </div>
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 @max-[132px]/kpi:mt-auto @max-[132px]/kpi:pt-1.5 @[200px]/kpi:mt-4">
          <p
            className={cn(
              "text-[1.75rem] leading-none font-semibold tracking-tight tabular-nums text-foreground @max-[132px]/kpi:text-[1.375rem] @[200px]/kpi:text-kpi-sm @[260px]/kpi:text-kpi",
              // Lakhs with paise do not fit half a phone at full size.
              typeof value === "string" && value.length > 9 && "text-[1.375rem]",
            )}
          >
            {empty ? "—" : typeof value === "string" ? <CountUp text={value} /> : value}
          </p>
          {!empty && <DeltaPill value={delta} invert={invert} label={`${label} change`} className="@max-[132px]/kpi:hidden" />}
        </div>
        <p className="mt-1 text-caption text-muted-foreground @max-[132px]/kpi:hidden @[200px]/kpi:mt-1.5 @[200px]/kpi:text-body-sm [&_b]:font-semibold [&_b]:text-foreground [&_strong]:font-semibold [&_strong]:text-foreground">
          {empty ? emptyText : comparison}
        </p>

        {!empty && target && target.target > 0 && <TargetBar {...target} />}

        {!!footer?.length && (
          <dl
            className={cn(
              // Phones: one short inline line ("Lost 0 · Open now 3") so the tile stays compact. Wider: the original columns.
              "mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5",
              "@[200px]/kpi:mt-5 @[200px]/kpi:grid @[200px]/kpi:gap-3",
              footer.length === 1
                ? "@[200px]/kpi:grid-cols-1"
                : footer.length === 2
                  ? "@[200px]/kpi:grid-cols-2"
                  : "@[200px]/kpi:grid-cols-3",
              footerInset && "@[200px]/kpi:rounded-lg @[200px]/kpi:bg-muted @[200px]/kpi:p-4",
            )}
          >
            {footer.slice(0, 3).map((s) => (
              <div key={s.label} className="flex min-w-0 items-baseline gap-1 @[200px]/kpi:block">
                <dt className="min-w-0 text-caption wrap-break-word text-muted-foreground">{s.label}</dt>
                <dd className="shrink-0 text-caption font-semibold tabular-nums text-foreground @[200px]/kpi:mt-0.5 @[200px]/kpi:text-sm">
                  {s.value}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </Card>
  )
}

/** Filled part chart-1 · remainder hatched chart-4 · gold mark at the target. Labelled in text. */
export function TargetBar({ actual, target, format, pace, name = "Target", phoneBarOnly = false }: KpiTarget) {
  const scale = Math.max(actual, target)
  const fill = scale > 0 ? Math.max(0, Math.min(1, actual / scale)) : 0
  const mark = scale > 0 ? target / scale : 1
  const pct = target > 0 ? (actual / target) * 100 : 0
  return (
    <div className={cn("mt-5", phoneBarOnly && "max-md:mt-3")}>
      <div
        role="meter"
        aria-label="Progress to target"
        aria-valuemin={0}
        aria-valuemax={target}
        aria-valuenow={Math.min(actual, target)}
        aria-valuetext={`${format(actual)} of ${format(target)} target (${pct.toFixed(1)}%)`}
        className={cn("relative h-7 overflow-visible", phoneBarOnly && "max-md:h-5 max-md:[&>[aria-hidden]]:hidden")}
      >
        <div className="absolute inset-0 overflow-hidden rounded-full bg-muted">
          <div className="absolute inset-y-0 left-0 bg-hatch [--hatch-color:var(--chart-4)]" style={{ width: `${mark * 100}%` }} />
          <div className="target-fill absolute inset-y-0 left-0 rounded-full bg-chart-1" style={{ width: `${fill * 100}%` }} />
        </div>
        <div aria-hidden className="absolute -inset-y-1 w-0.5 rounded-full bg-gold" style={{ left: `calc(${mark * 100}% - 1px)` }} />
        {pace !== undefined && (
          <div
            aria-hidden
            className="absolute -inset-y-1.5 w-1 rounded-full bg-foreground ring-2 ring-card"
            style={{ left: `calc(${pace * mark * 100}% - 2px)` }}
          />
        )}
      </div>
      <div
        className={cn(
          "mt-2 flex items-center justify-between gap-2 text-caption text-muted-foreground tabular-nums",
          phoneBarOnly && "max-md:hidden",
        )}
      >
        <span>{pace === undefined ? format(0) : `Today's mark ${format(target * pace)}`}</span>
        <span>
          {name} <span className="font-medium text-foreground">{format(target)}</span> · {pct.toFixed(1)}%
        </span>
      </div>
    </div>
  )
}

export function KpiCardSkeleton({ visual = false }: { visual?: boolean }) {
  return (
    <Card className="gap-0 px-5" aria-hidden>
      <div className="flex items-center gap-2">
        <Skeleton className="size-6 rounded-full" />
        <Skeleton className="h-3.5 w-28" />
      </div>
      <Skeleton className="mt-4 h-9 w-36" />
      <Skeleton className="mt-2 h-3.5 w-40" />
      {visual && <Skeleton className="mt-5 h-7 w-full rounded-full" />}
    </Card>
  )
}
