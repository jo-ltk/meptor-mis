"use client"

/**
 * Chart building blocks – official shadcn Charts (ChartContainer / ChartTooltip) around Recharts
 * primitives, each rendered inside a <ChartCard> (title · description · action · legend · empty state).
 * Colours come only from --chart-1 … --chart-5 with FIXED meanings (see components/dashboard/chart-colors):
 * Google/Income 1 · Meta/comparison 2 · Target 3 (gold) · other/neutral 4 · emphasis 5.
 *
 * The card, legend and empty state render with the page; the plot itself (Recharts, ./chart-plots) is downloaded as soon as a
 * chart mounts and drawn when the card nears the viewport, with the chart skeleton at the plot's exact size until then.
 */
import * as React from "react"
import { ChartCard } from "@/components/dashboard/chart-card"
import type { ChartColorIndex } from "@/components/dashboard/chart-colors"
import { Skeleton } from "@/components/ui/skeleton"
import type { ChartConfig } from "@/components/ui/chart"
import type { PlotProps } from "@/components/chart-plots"
import { cn } from "@/lib/utils"

export type Series = { key: string; label: string; color: ChartColorIndex }

/** Card chrome shared by every chart. */
export type ChartCardProps = {
  title: string
  description?: React.ReactNode
  action?: React.ReactNode
  className?: string
  /** Shown under "No data for this period". */
  periodName?: string
  emptyMessage?: string
}

type PlotsModule = typeof import("@/components/chart-plots")
/** The Recharts chunk, once loaded (module scope: every chart after the first renders it synchronously). */
let plotsModule: PlotsModule | null = null
let plotsPromise: Promise<PlotsModule> | null = null
function loadChartPlots(): Promise<PlotsModule> {
  plotsPromise ??= import("@/components/chart-plots").then(
    (m) => (plotsModule = m),
    (error: unknown) => {
      // A failed download is not cached: Retry (or the next chart) asks for the chunk again.
      plotsPromise = null
      throw error
    },
  )
  return plotsPromise
}
/** Warm the Recharts chunk before the first chart tab click (hover/focus), so it does not wait on the download. */
export function preloadChartPlots() {
  loadChartPlots().catch(() => {})
}

/** After this long without the chart code, the placeholder says so and offers Retry instead of "Loading chart…" forever. */
export const CHART_SLOW_MS = 3_000

const RETRY_BUTTON =
  "inline-flex min-h-8 items-center justify-center gap-1.5 rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"

/** Catches a plot that throws while drawing, so one broken chart never blanks the page. */
class PlotBoundary extends React.Component<
  { fallback: (retry: () => void) => React.ReactNode; children: React.ReactNode },
  { failed: boolean }
> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? this.props.fallback(() => this.setState({ failed: false })) : this.props.children
  }
}

/**
 * The plot of one chart card. The data is already on the page (server-rendered), so only the Recharts code is fetched: it
 * starts downloading as soon as a chart mounts (not when it scrolls into view), the plot draws once the card is near the
 * viewport and the code is there, and no Suspense boundary is involved, so nothing can keep it on "Loading chart…".
 * A slow or failed download shows a message with Retry.
 */
function Plot({ className, style, ...plot }: PlotProps) {
  const ref = React.useRef<HTMLDivElement>(null)
  const [near, setNear] = React.useState(false)
  const [mod, setMod] = React.useState<PlotsModule | null>(() => plotsModule)
  const [problem, setProblem] = React.useState<null | "slow" | "error">(null)
  const [attempt, setAttempt] = React.useState(0)

  React.useEffect(() => {
    if (mod) return
    let live = true
    const slow = window.setTimeout(() => {
      if (live) setProblem((p) => p ?? "slow")
    }, CHART_SLOW_MS)
    loadChartPlots().then(
      (m) => {
        if (!live) return
        setProblem(null)
        setMod(m)
      },
      () => {
        if (live) setProblem("error")
      },
    )
    return () => {
      live = false
      window.clearTimeout(slow)
    }
  }, [mod, attempt])

  React.useEffect(() => {
    const el = ref.current
    if (!el || near) return
    if (typeof IntersectionObserver === "undefined") {
      const raf = requestAnimationFrame(() => setNear(true))
      return () => cancelAnimationFrame(raf)
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setNear(true)
          io.disconnect()
        }
      },
      { rootMargin: "400px" },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [near])

  const retry = () => {
    setProblem(null)
    setAttempt((n) => n + 1)
  }
  // A labelled placeholder, never a blank box: staff (and screenshots) can see the chart is loading, or why it is not.
  const placeholder = (state: null | "slow" | "error", onRetry: () => void = retry) => (
    <Skeleton
      ref={ref}
      className={cn(
        "flex w-full flex-col items-center justify-center gap-2 rounded-lg px-4 text-center",
        state && "animate-none",
        className,
      )}
      style={style}
      role="status"
      aria-label={state === "error" ? "Chart could not load" : state === "slow" ? "Chart is loading slowly" : "Loading chart"}
    >
      <span className="text-caption text-muted-foreground">
        {state === "error"
          ? "The chart could not load. Check your connection and try again."
          : state === "slow"
            ? "The chart is taking longer than usual to load."
            : "Loading chart…"}
      </span>
      {state && (
        <button type="button" className={RETRY_BUTTON} onClick={onRetry}>
          Retry
        </button>
      )}
    </Skeleton>
  )
  // Once the code is here, draw: waiting for the viewport observer kept charts on "Loading chart…" >15s when it never fired.
  if (!mod) return placeholder(problem)
  const ChartPlot = mod.default
  return (
    <PlotBoundary fallback={(reset) => placeholder("error", reset)}>
      <ChartPlot {...(plot as PlotProps)} className={className} style={style} />
    </PlotBoundary>
  )
}

function configOf(series: Series[]): ChartConfig {
  return Object.fromEntries(series.map((s) => [s.key, { label: s.label, color: `var(--chart-${s.color})` }]))
}

const hasValues = (data: Record<string, unknown>[], keys: string[]) => data.some((d) => keys.some((k) => Number(d[k] ?? 0) !== 0))

export function TrendChart({
  data,
  series,
  kind = "area",
  stacked = false,
  xKey = "label",
  currency,
  ...card
}: {
  data: Record<string, string | number>[]
  series: Series[]
  kind?: "area" | "line"
  stacked?: boolean
  xKey?: string
  currency?: string
} & ChartCardProps) {
  const config = configOf(series)
  return (
    <ChartCard
      {...card}
      config={config}
      state={
        hasValues(
          data,
          series.map((s) => s.key),
        )
          ? "ready"
          : "empty"
      }
    >
      <Plot
        kind="trend"
        config={config}
        data={data}
        series={series}
        line={kind === "line"}
        stacked={stacked}
        xKey={xKey}
        currency={currency}
      />
    </ChartCard>
  )
}

export function BarsChart({
  data,
  series,
  xKey = "label",
  stacked = false,
  horizontal = false,
  currency,
  height,
  labels = false,
  ...card
}: {
  data: Record<string, string | number | null>[]
  series: Series[]
  xKey?: string
  stacked?: boolean
  horizontal?: boolean
  currency?: string
  height?: number
  labels?: boolean
} & ChartCardProps) {
  const config = configOf(series)
  return (
    <ChartCard
      {...card}
      config={config}
      height={height}
      state={
        hasValues(
          data as Record<string, unknown>[],
          series.map((s) => s.key),
        )
          ? "ready"
          : "empty"
      }
    >
      <Plot
        kind="bars"
        config={config}
        data={data}
        series={series}
        xKey={xKey}
        stacked={stacked}
        horizontal={horizontal}
        currency={currency}
        labels={labels}
      />
    </ChartCard>
  )
}

/** Stage funnel as a horizontal bar chart (a funnel shape adds nothing a sorted bar does not show). */
export function FunnelChart({
  rows,
  ...card
}: { rows: { label: string; total: number; pctOfEnquiries: number | null }[] } & ChartCardProps) {
  const config: ChartConfig = { total: { label: "Leads", color: "var(--chart-1)" } }
  const data = rows.map((r) => ({ label: r.label, total: r.total, pct: r.pctOfEnquiries }))
  return (
    <ChartCard
      {...card}
      config={config}
      legend={false}
      height={Math.max(160, rows.length * 30 + 20)}
      state={rows.some((r) => r.total) ? "ready" : "empty"}
      emptyMessage={card.emptyMessage ?? "No stage movements recorded for this period"}
    >
      <Plot kind="funnel" config={config} data={data} />
    </ChartCard>
  )
}

/** Share of one whole (≤5 parts, e.g. source share). Every slice is labelled. */
export function DonutChart({
  data,
  centerLabel,
  donut = true,
  ...card
}: {
  data: { key: string; label: string; value: number; color: ChartColorIndex }[]
  centerLabel?: string
  donut?: boolean
} & ChartCardProps) {
  const total = data.reduce((a, d) => a + d.value, 0)
  const positiveData = data.filter((d) => d.value > 0)
  const chartData = positiveData.map((d, i) => ({ key: `slice-${i}`, label: d.label, value: d.value, fill: `var(--chart-${d.color})` }))
  const config: ChartConfig = Object.fromEntries(
    positiveData.map((d, i) => [`slice-${i}`, { label: d.label, color: `var(--chart-${d.color})` }]),
  )
  return (
    <ChartCard {...card} config={config} state={total ? "ready" : "empty"} height="h-[200px] md:h-[240px]">
      <Plot kind="donut" config={config} data={chartData} total={total} donut={donut} centerLabel={centerLabel} />
    </ChartCard>
  )
}

/**
 * Collected (chart-1 bars) vs target (gold dashed step line) on ONE money axis for a single currency.
 * The part of a month's target not yet collected is drawn as a hatched remainder on top of the bar.
 */
export function IncomeVsTargetChart({
  data,
  currency,
  ...card
}: { data: Record<string, string | number>[]; currency: string } & ChartCardProps) {
  const ck = `collected_${currency}`
  const tk = `target_${currency}`
  const rk = `remaining_${currency}`
  const config: ChartConfig = {
    [ck]: { label: "Collected", color: "var(--chart-1)" },
    [rk]: { label: "Remaining to target", color: "var(--chart-4)" },
    [tk]: { label: "Target", color: "var(--chart-3)" },
  }
  // Months without a target are gaps, not a zero target.
  const rows = data.map((d) => {
    const c = Number(d[ck]) || 0
    const t = Number(d[tk]) || 0
    return { ...d, [tk]: t ? t : null, [rk]: t > c ? t - c : 0 }
  })
  return (
    <ChartCard
      {...card}
      config={config}
      state={hasValues(data, [ck, tk]) ? "ready" : "empty"}
      emptyMessage={card.emptyMessage ?? `No ${currency} income or targets in this period`}
    >
      <Plot kind="income" config={config} data={rows} currency={currency} ck={ck} tk={tk} rk={rk} />
    </ChartCard>
  )
}
