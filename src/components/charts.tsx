"use client"

/**
 * Chart building blocks – official shadcn Charts (ChartContainer / ChartTooltip) around Recharts
 * primitives, each rendered inside a <ChartCard> (title · description · action · legend · empty state).
 * Colours come only from --chart-1 … --chart-5 with FIXED meanings (see components/dashboard/chart-colors):
 * Google/Income 1 · Meta/comparison 2 · Target 3 (gold) · other/neutral 4 · emphasis 5.
 */
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, ComposedChart, LabelList, Line, LineChart, Pie, PieChart, XAxis, YAxis, type PieLabelRenderProps } from "recharts"
import { useIsMobile } from "@/hooks/use-mobile"
import { ChartCard, HatchPattern } from "@/components/dashboard/chart-card"
import type { ChartColorIndex } from "@/components/dashboard/chart-colors"
import { ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart"
import { useReducedMotion } from "@/hooks/use-reduced-motion"
import { formatInt, formatMoney } from "@/lib/format"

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

function configOf(series: Series[]): ChartConfig {
  return Object.fromEntries(series.map((s) => [s.key, { label: s.label, color: `var(--chart-${s.color})` }]))
}

const hasValues = (data: Record<string, unknown>[], keys: string[]) => data.some((d) => keys.some((k) => Number(d[k] ?? 0) !== 0))

const GRID = <CartesianGrid vertical={false} strokeDasharray="3 3" stroke="var(--border)" />
const TICK = { fontSize: 12 }
const PILL = [999, 999, 999, 999] as [number, number, number, number]

function ValueRow({ label, value }: { label: React.ReactNode; value: string }) {
  return (
    <div className="flex w-full items-center justify-between gap-4">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-medium tabular-nums text-foreground">{value}</span>
    </div>
  )
}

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
  const animate = !useReducedMotion()
  const config = configOf(series)
  const fmt = (v: unknown) => (currency ? formatMoney(Number(v), currency) : formatInt(Number(v)))
  const tooltip = (
    <ChartTooltip cursor={{ stroke: "var(--border)" }} content={<ChartTooltipContent indicator="line" formatter={(value, name) => <ValueRow label={config[name as string]?.label ?? name} value={fmt(value)} />} />} />
  )
  const axes = (
    <>
      {GRID}
      <XAxis dataKey={xKey} tickLine={false} axisLine={false} tickMargin={8} minTickGap={16} tick={TICK} />
      <YAxis tickLine={false} axisLine={false} width={currency ? 64 : 36} allowDecimals={false} tick={TICK} tickFormatter={(v) => (currency ? formatMoney(v, undefined, { compact: true }) : formatInt(v))} />
    </>
  )
  return (
    <ChartCard {...card} config={config} state={hasValues(data, series.map((s) => s.key)) ? "ready" : "empty"}>
      {kind === "line" ? (
        <LineChart data={data} margin={{ left: 4, right: 12, top: 8 }} accessibilityLayer>
          {axes}
          {tooltip}
          {series.map((s) => (
            <Line isAnimationActive={animate} key={s.key} dataKey={s.key} type="monotone" stroke={`var(--color-${s.key})`} strokeWidth={2} dot={false} activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--card)" }} />
          ))}
        </LineChart>
      ) : (
        <AreaChart data={data} margin={{ left: 4, right: 12, top: 8 }} accessibilityLayer>
          {axes}
          {tooltip}
          {series.map((s) => (
            <Area isAnimationActive={animate}
              key={s.key}
              dataKey={s.key}
              type="monotone"
              stackId={stacked ? "a" : undefined}
              stroke={`var(--color-${s.key})`}
              fill={`var(--color-${s.key})`}
              fillOpacity={0.15}
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--card)" }}
            />
          ))}
        </AreaChart>
      )}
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
  const animate = !useReducedMotion()
  const narrow = useIsMobile()
  const config = configOf(series)
  const fmt = (v: unknown) => (currency ? formatMoney(Number(v), currency) : formatInt(Number(v)))
  const last = series.length - 1
  // Fully rounded bars; in a stack only the outer end of the top segment is rounded.
  const radius = (i: number): number | [number, number, number, number] =>
    !stacked ? PILL : i === last ? (horizontal ? [0, 6, 6, 0] : [6, 6, 0, 0]) : 0
  return (
    <ChartCard {...card} config={config} height={height} state={hasValues(data as Record<string, unknown>[], series.map((s) => s.key)) ? "ready" : "empty"}>
      <BarChart data={data} layout={horizontal ? "vertical" : "horizontal"} margin={{ left: 4, right: labels ? 40 : 12, top: 8 }} barGap={3} barCategoryGap="22%" accessibilityLayer>
        {!horizontal && GRID}
        {horizontal ? (
          <>
            <XAxis type="number" hide allowDecimals={false} />
            <YAxis type="category" dataKey={xKey} tickLine={false} axisLine={false} width={narrow ? 96 : 150} tick={narrow ? { ...TICK, fontSize: 11 } : TICK} interval={0} />
          </>
        ) : (
          <>
            <XAxis dataKey={xKey} tickLine={false} axisLine={false} tickMargin={8} minTickGap={8} tick={TICK} />
            <YAxis tickLine={false} axisLine={false} width={currency ? 64 : 36} allowDecimals={false} tick={TICK} tickFormatter={(v) => (currency ? formatMoney(v, undefined, { compact: true }) : formatInt(v))} />
          </>
        )}
        <ChartTooltip cursor={{ fill: "var(--muted)", radius: 8 } as never} content={<ChartTooltipContent formatter={(value, name) => <ValueRow label={config[name as string]?.label ?? name} value={fmt(value)} />} />} />
        {series.map((s, i) => (
          <Bar isAnimationActive={animate} key={s.key} dataKey={s.key} stackId={stacked ? "a" : undefined} fill={`var(--color-${s.key})`} radius={radius(i)} maxBarSize={horizontal ? 18 : 28}>
            {labels && !stacked && <LabelList dataKey={s.key} position={horizontal ? "right" : "top"} className="fill-foreground" fontSize={11} formatter={(v: unknown) => (Number(v) ? fmt(v) : "")} />}
          </Bar>
        ))}
      </BarChart>
    </ChartCard>
  )
}

/** Stage funnel as a horizontal bar chart (a funnel shape adds nothing a sorted bar does not show). */
export function FunnelChart({ rows, ...card }: { rows: { label: string; total: number; pctOfEnquiries: number | null }[] } & ChartCardProps) {
  const animate = !useReducedMotion()
  const narrow = useIsMobile()
  const config: ChartConfig = { total: { label: "Leads", color: "var(--chart-1)" } }
  const data = rows.map((r) => ({ label: r.label, total: r.total, pct: r.pctOfEnquiries }))
  return (
    <ChartCard
      {...card}
      config={config}
      legend={false}
      height={Math.max(200, rows.length * 34 + 24)}
      state={rows.some((r) => r.total) ? "ready" : "empty"}
      emptyMessage={card.emptyMessage ?? "No stage movements recorded for this period"}
    >
      <BarChart data={data} layout="vertical" margin={{ left: 0, right: narrow ? 32 : 56, top: 4 }} accessibilityLayer>
        <XAxis type="number" hide allowDecimals={false} />
        <YAxis type="category" dataKey="label" tickLine={false} axisLine={false} width={narrow ? 104 : 170} interval={0} tick={narrow ? { ...TICK, fontSize: 11 } : TICK} />
        <ChartTooltip
          cursor={{ fill: "var(--muted)" }}
          content={
            <ChartTooltipContent
              hideIndicator
              formatter={(value, _n, item) => (
                <div className="grid gap-0.5">
                  <span className="font-medium tabular-nums text-foreground">{formatInt(Number(value))} leads</span>
                  {item?.payload?.pct !== null && item?.payload?.pct !== undefined && <span className="text-muted-foreground">{item.payload.pct}% of enquiries</span>}
                </div>
              )}
            />
          }
        />
        <Bar isAnimationActive={animate} dataKey="total" fill="var(--color-total)" radius={PILL} maxBarSize={18}>
          <LabelList dataKey="total" position="right" className="fill-foreground" fontSize={11} formatter={(v: unknown) => formatInt(Number(v))} />
        </Bar>
      </BarChart>
    </ChartCard>
  )
}

/** Share of one whole (≤5 parts, e.g. source share). Every slice is labelled. */
export function DonutChart({
  data,
  centerLabel,
  donut = true,
  ...card
}: { data: { key: string; label: string; value: number; color: ChartColorIndex }[]; centerLabel?: string; donut?: boolean } & ChartCardProps) {
  const animate = !useReducedMotion()
  const total = data.reduce((a, d) => a + d.value, 0)
  const config: ChartConfig = Object.fromEntries(data.map((d) => [d.key, { label: d.label, color: `var(--chart-${d.color})` }]))
  const chartData = data.filter((d) => d.value > 0).map((d) => ({ key: d.key, label: d.label, value: d.value, fill: `var(--color-${d.key})` }))
  return (
    <ChartCard {...card} config={config} state={total ? "ready" : "empty"} height="h-[240px] md:h-[260px]">
      <PieChart accessibilityLayer margin={{ top: 16, bottom: 16 }}>
        <ChartTooltip
          content={
            <ChartTooltipContent
              nameKey="key"
              hideLabel
              formatter={(value, _n, item) => <ValueRow label={config[item?.payload?.key as string]?.label} value={`${formatInt(Number(value))} (${Math.round((100 * Number(value)) / total)}%)`} />}
            />
          }
        />
        <Pie isAnimationActive={animate}
          data={chartData}
          dataKey="value"
          nameKey="key"
          innerRadius={donut ? "56%" : 0}
          outerRadius="78%"
          strokeWidth={3}
          stroke="var(--card)"
          paddingAngle={1}
          labelLine={false}
          label={(p: PieLabelRenderProps) => {
            const row = p.payload as { label?: string; value?: number } | undefined
            return (
              <text x={p.x} y={p.y} textAnchor={p.textAnchor as "start" | "middle" | "end"} dominantBaseline="central" className="fill-muted-foreground text-[11px] tabular-nums">
                {row?.label} {Math.round((100 * Number(row?.value ?? 0)) / total)}%
              </text>
            )
          }}
        >
          {chartData.map((d) => (
            <Cell key={d.key} fill={d.fill} />
          ))}
        </Pie>
        {donut && centerLabel && (
          <text x="50%" y="50%" textAnchor="middle" dominantBaseline="middle">
            <tspan x="50%" dy="-0.2em" className="fill-foreground text-2xl font-semibold tabular-nums">
              {formatInt(total)}
            </tspan>
            <tspan x="50%" dy="1.4em" className="fill-muted-foreground text-xs">
              {centerLabel}
            </tspan>
          </text>
        )}
      </PieChart>
    </ChartCard>
  )
}

/**
 * Collected (chart-1 bars) vs target (gold dashed step line) on ONE money axis for a single currency.
 * The part of a month's target not yet collected is drawn as a hatched remainder on top of the bar.
 */
export function IncomeVsTargetChart({ data, currency, ...card }: { data: Record<string, string | number>[]; currency: string } & ChartCardProps) {
  const animate = !useReducedMotion()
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
  const hatchId = `hatch-${currency}`
  return (
    <ChartCard
      {...card}
      config={config}
      state={hasValues(data, [ck, tk]) ? "ready" : "empty"}
      emptyMessage={card.emptyMessage ?? `No ${currency} income or targets in this period`}
    >
      <ComposedChart data={rows} margin={{ left: 4, right: 12, top: 8 }} barGap={3} accessibilityLayer>
        <defs>
          <HatchPattern id={hatchId} color="var(--chart-4)" />
        </defs>
        {GRID}
        <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} tick={TICK} />
        <YAxis tickLine={false} axisLine={false} width={64} tick={TICK} tickFormatter={(v) => formatMoney(v, undefined, { compact: true })} />
        <ChartTooltip
          cursor={{ fill: "var(--muted)" }}
          content={<ChartTooltipContent formatter={(value, name) => <ValueRow label={config[name as string]?.label} value={formatMoney(Number(value), currency)} />} />}
        />
        <Bar isAnimationActive={animate} dataKey={ck} stackId="m" fill={`var(--color-${ck})`} maxBarSize={28} />
        <Bar isAnimationActive={animate} dataKey={rk} stackId="m" fill={`url(#${hatchId})`} stroke="var(--chart-4)" strokeWidth={1} radius={[6, 6, 0, 0]} maxBarSize={28} />
        <Line isAnimationActive={animate} dataKey={tk} type="stepAfter" stroke={`var(--color-${tk})`} strokeWidth={2} dot={false} activeDot={{ r: 4 }} strokeDasharray="5 4" connectNulls={false} />
      </ComposedChart>
    </ChartCard>
  )
}
