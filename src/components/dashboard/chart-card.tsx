"use client"

import { cloneElement } from "react"
import { CircleAlertIcon, RotateCwIcon } from "lucide-react"
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { SurfaceCard } from "@/components/dashboard/glass-surface"
import { CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import type { ChartConfig } from "@/components/ui/chart"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

export type ChartState = "ready" | "loading" | "empty" | "error"

export type ChartPeriod = {
  value: string
  options: { value: string; label: string }[]
  onValueChange: (value: string) => void
  label?: string
}

/**
 * A Card holding one official shadcn chart: title · one-line description · optional period select /
 * action · the plot (ChartContainer + Recharts) · legend below (only with 2+ series).
 * States: loading = skeleton at plot height · empty = "No data for this period" · error = inline Alert + Retry.
 */
export function ChartCard({
  title,
  description,
  config,
  children,
  period,
  action,
  state = "ready",
  emptyMessage = "No data for this period",
  periodName,
  errorMessage = "The chart data could not be loaded.",
  onRetry,
  legend,
  height = "h-[180px] md:h-[220px]",
  className,
  contentClassName,
  footer,
}: {
  title: string
  description?: React.ReactNode
  config: ChartConfig
  /** The plot: an element that takes the container's className/style (see Plot in components/charts). */
  children: React.ReactElement<{ className?: string; style?: React.CSSProperties }>
  period?: ChartPeriod
  /** Alternative to `period` – any compact control (currency select …). */
  action?: React.ReactNode
  state?: ChartState
  emptyMessage?: string
  /** Shown under the empty message, e.g. "Oct 2026". */
  periodName?: string
  errorMessage?: string
  onRetry?: () => void
  /** Legend keys to show (defaults to every config key); false hides it. Shown only with 2+ entries. */
  legend?: string[] | false
  /** Plot height: Tailwind classes, or a pixel number for data-driven heights. */
  height?: string | number
  className?: string
  contentClassName?: string
  footer?: React.ReactNode
}) {
  const legendKeys = legend === false ? [] : (legend ?? Object.keys(config))
  const hClass = typeof height === "string" ? height : undefined
  // The plot needs a real height: Recharts' ResponsiveContainer draws nothing in a 0px box. Class heights are used as the
  // flex basis and may grow, so a chart stretched by a taller neighbour fills the space instead of leaving it blank.
  // (Never derive class names at runtime, e.g. h- -> min-h-: Tailwind only generates classes written out in source.)
  const plotClass = height === undefined ? "h-[240px]" : hClass
  const hStyle = typeof height === "number" ? { height } : undefined
  return (
    <SurfaceCard className={cn("h-full min-w-0", className)}>
      {/* Phones: the action / period control drops below the title and description instead of squeezing them. */}
      <CardHeader className="max-sm:grid-cols-1!">
        <CardTitle>{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
        {(period || action) && (
          <CardAction className="flex items-center gap-2 max-sm:col-start-1 max-sm:row-span-1 max-sm:row-start-auto max-sm:mt-2 max-sm:w-full max-sm:justify-self-stretch">
            {action}
            {period && (
              <Select value={period.value} onValueChange={(v) => period.onValueChange(v as string)}>
                <SelectTrigger size="sm" className="rounded-full" aria-label={period.label ?? `${title} period`}>
                  <SelectValue>{period.options.find((o) => o.value === period.value)?.label}</SelectValue>
                </SelectTrigger>
                <SelectContent align="end">
                  {period.options.map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </CardAction>
        )}
      </CardHeader>
      <CardContent className={cn("flex min-h-0 min-w-0 flex-1 flex-col", contentClassName)}>
        {state === "loading" ? (
          <Skeleton
            className={cn("flex w-full items-center justify-center rounded-lg", plotClass)}
            style={hStyle ?? undefined}
            role="status"
            aria-label="Loading chart"
          >
            <span className="text-caption text-muted-foreground">Loading chart…</span>
          </Skeleton>
        ) : state === "error" ? (
          <Alert variant="destructive">
            <CircleAlertIcon />
            <AlertTitle>Chart unavailable</AlertTitle>
            <AlertDescription>{errorMessage}</AlertDescription>
            {onRetry && (
              <AlertAction>
                <Button size="xs" variant="outline" onClick={onRetry}>
                  <RotateCwIcon />
                  Retry
                </Button>
              </AlertAction>
            )}
          </Alert>
        ) : state === "empty" ? (
          <ChartEmpty message={emptyMessage} periodName={periodName} className={hClass ?? "h-[180px]"} />
        ) : (
          <>
            {cloneElement(children, { className: cn("aspect-auto w-full shrink-0", plotClass && cn("grow", plotClass)), style: hStyle })}
            {legendKeys.length > 1 && <ChartLegendList config={config} keys={legendKeys} />}
          </>
        )}
        {footer}
      </CardContent>
    </SurfaceCard>
  )
}

export function ChartEmpty({
  message = "No data for this period",
  periodName,
  className,
}: {
  message?: string
  periodName?: string
  className?: string
}) {
  return (
    <div className={cn("flex flex-col items-center justify-center gap-1 rounded-lg bg-muted/60 px-4 text-center", className)}>
      <p className="text-label text-foreground">{message}</p>
      {periodName && <p className="text-caption text-muted-foreground">{periodName}</p>}
    </div>
  )
}

/** Left-aligned legend below the plot. */
export function ChartLegendList({ config, keys }: { config: ChartConfig; keys?: string[] }) {
  const entries = (keys ?? Object.keys(config)).filter((k) => config[k])
  return (
    <ul className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1" aria-label="Legend">
      {entries.map((k) => {
        const c = config[k]
        const color = "color" in c ? c.color : undefined
        return (
          <li key={k} className="flex items-center gap-1.5 text-caption text-muted-foreground">
            <span aria-hidden className="size-2 shrink-0 rounded-[3px]" style={{ background: color }} />
            {c.label}
          </li>
        )
      })}
    </ul>
  )
}

/** Hatched SVG pattern for "remaining to target" / "in progress" bars. Put inside the chart's <defs>. */
export function HatchPattern({ id, color = "var(--chart-1)" }: { id: string; color?: string }) {
  return (
    <pattern id={id} patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(135)">
      <rect width="6" height="6" fill="var(--card)" />
      <line x1="0" y1="0" x2="0" y2="6" stroke={color} strokeWidth="2" />
    </pattern>
  )
}
