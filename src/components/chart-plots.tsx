"use client"

// The Recharts half of the charts in ./charts. Loaded on demand (React.lazy) when a chart card nears the viewport,
// so Recharts is neither server-rendered, downloaded nor hydrated with the page.
import * as React from "react"
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  LabelList,
  Line,
  LineChart,
  Pie,
  PieChart,
  XAxis,
  YAxis,
  type PieLabelRenderProps,
} from "recharts"
import { HatchPattern } from "@/components/dashboard/chart-card"
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart"
import { useIsMobile } from "@/hooks/use-mobile"
import { useReducedMotion } from "@/hooks/use-reduced-motion"
import { formatInt, formatMoney } from "@/lib/format"

type Series = { key: string }

export type PlotProps = { className?: string; style?: React.CSSProperties; config: ChartConfig } & (
  | {
      kind: "trend"
      data: Record<string, string | number>[]
      series: Series[]
      line: boolean
      stacked: boolean
      xKey: string
      currency?: string
    }
  | {
      kind: "bars"
      data: Record<string, string | number | null>[]
      series: Series[]
      xKey: string
      stacked: boolean
      horizontal: boolean
      currency?: string
      labels: boolean
    }
  | { kind: "funnel"; data: { label: string; total: number; pct: number | null }[] }
  | {
      kind: "donut"
      data: { key: string; label: string; value: number; fill: string }[]
      total: number
      donut: boolean
      centerLabel?: string
    }
  | { kind: "income"; data: Record<string, string | number | null>[]; currency: string; ck: string; tk: string; rk: string }
)

// Charts drawn while the page is still loading skip the grow-in animation (it re-renders every bar on each frame);
// charts scrolled into view later animate as before.
let pageSettled = false
if (typeof window !== "undefined") {
  const settle = () => window.setTimeout(() => (pageSettled = true), 1000)
  if (document.readyState === "complete") settle()
  else window.addEventListener("load", settle, { once: true })
}
function useChartAnimation() {
  const reduced = useReducedMotion()
  const [animateOnMount] = React.useState(() => pageSettled)
  return !reduced && animateOnMount
}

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

export default function ChartPlot({ className, style, config, ...plot }: PlotProps) {
  const animate = useChartAnimation()
  const narrow = useIsMobile()
  let chart: React.ReactElement

  if (plot.kind === "trend") {
    const { data, series, line, stacked, xKey, currency } = plot
    const fmt = (v: unknown) => (currency ? formatMoney(Number(v), currency) : formatInt(Number(v)))
    const tooltip = (
      <ChartTooltip
        cursor={{ stroke: "var(--border)" }}
        content={
          <ChartTooltipContent
            indicator="line"
            formatter={(value, name) => <ValueRow label={config[name as string]?.label ?? name} value={fmt(value)} />}
          />
        }
      />
    )
    const axes = (
      <>
        {GRID}
        <XAxis dataKey={xKey} tickLine={false} axisLine={false} tickMargin={8} minTickGap={16} tick={TICK} />
        <YAxis
          tickLine={false}
          axisLine={false}
          width={currency ? 64 : 36}
          allowDecimals={false}
          tick={TICK}
          tickFormatter={(v) => (currency ? formatMoney(v, undefined, { compact: true }) : formatInt(v))}
        />
      </>
    )
    chart = line ? (
      <LineChart data={data} margin={{ left: 4, right: 12, top: 8 }} accessibilityLayer>
        {axes}
        {tooltip}
        {series.map((s) => (
          <Line
            isAnimationActive={animate}
            animationDuration={600}
            key={s.key}
            dataKey={s.key}
            type="monotone"
            stroke={`var(--color-${s.key})`}
            strokeWidth={2}
            dot={false}
            activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--card)" }}
          />
        ))}
      </LineChart>
    ) : (
      <AreaChart data={data} margin={{ left: 4, right: 12, top: 8 }} accessibilityLayer>
        {axes}
        {tooltip}
        {series.map((s) => (
          <Area
            isAnimationActive={animate}
            animationDuration={600}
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
    )
  } else if (plot.kind === "bars") {
    const { data, series, xKey, stacked, horizontal, currency, labels } = plot
    const fmt = (v: unknown) => (currency ? formatMoney(Number(v), currency) : formatInt(Number(v)))
    const last = series.length - 1
    // Fully rounded bars; in a stack only the outer end of the top segment is rounded.
    const radius = (i: number): number | [number, number, number, number] =>
      !stacked ? PILL : i === last ? (horizontal ? [0, 6, 6, 0] : [6, 6, 0, 0]) : 0
    chart = (
      <BarChart
        data={data}
        layout={horizontal ? "vertical" : "horizontal"}
        margin={{ left: 4, right: labels ? 40 : 12, top: 8 }}
        barGap={3}
        barCategoryGap="22%"
        accessibilityLayer
      >
        {!horizontal && GRID}
        {horizontal ? (
          <>
            <XAxis type="number" hide allowDecimals={false} />
            <YAxis
              type="category"
              dataKey={xKey}
              tickLine={false}
              axisLine={false}
              width={narrow ? 96 : 150}
              tick={narrow ? { ...TICK, fontSize: 11 } : TICK}
              interval={0}
            />
          </>
        ) : (
          <>
            <XAxis dataKey={xKey} tickLine={false} axisLine={false} tickMargin={8} minTickGap={8} tick={TICK} />
            <YAxis
              tickLine={false}
              axisLine={false}
              width={currency ? 64 : 36}
              allowDecimals={false}
              tick={TICK}
              tickFormatter={(v) => (currency ? formatMoney(v, undefined, { compact: true }) : formatInt(v))}
            />
          </>
        )}
        <ChartTooltip
          cursor={{ fill: "var(--muted)", radius: 8 } as never}
          content={
            <ChartTooltipContent
              formatter={(value, name) => <ValueRow label={config[name as string]?.label ?? name} value={fmt(value)} />}
            />
          }
        />
        {series.map((s, i) => (
          <Bar
            isAnimationActive={animate}
            animationDuration={600}
            key={s.key}
            dataKey={s.key}
            stackId={stacked ? "a" : undefined}
            fill={`var(--color-${s.key})`}
            radius={radius(i)}
            maxBarSize={horizontal ? 18 : 28}
          >
            {labels && !stacked && (
              <LabelList
                dataKey={s.key}
                position={horizontal ? "right" : "top"}
                className="fill-foreground"
                fontSize={11}
                formatter={(v: unknown) => (Number(v) ? fmt(v) : "")}
              />
            )}
          </Bar>
        ))}
      </BarChart>
    )
  } else if (plot.kind === "funnel") {
    chart = (
      <BarChart data={plot.data} layout="vertical" margin={{ left: 0, right: narrow ? 32 : 56, top: 4 }} accessibilityLayer>
        <XAxis type="number" hide allowDecimals={false} />
        <YAxis
          type="category"
          dataKey="label"
          tickLine={false}
          axisLine={false}
          width={narrow ? 104 : 170}
          interval={0}
          tick={narrow ? { ...TICK, fontSize: 11 } : TICK}
        />
        <ChartTooltip
          cursor={{ fill: "var(--muted)" }}
          content={
            <ChartTooltipContent
              hideIndicator
              formatter={(value, _n, item) => (
                <div className="grid gap-0.5">
                  <span className="font-medium tabular-nums text-foreground">{formatInt(Number(value))} leads</span>
                  {item?.payload?.pct !== null && item?.payload?.pct !== undefined && (
                    <span className="text-muted-foreground">{item.payload.pct}% of enquiries</span>
                  )}
                </div>
              )}
            />
          }
        />
        <Bar isAnimationActive={animate} animationDuration={600} dataKey="total" fill="var(--chart-1)" radius={PILL} maxBarSize={18}>
          <LabelList
            dataKey="total"
            position="right"
            className="fill-foreground"
            fontSize={11}
            formatter={(v: unknown) => formatInt(Number(v))}
          />
        </Bar>
      </BarChart>
    )
  } else if (plot.kind === "donut") {
    const { data, total, donut, centerLabel } = plot
    chart = (
      <PieChart accessibilityLayer margin={{ top: 16, bottom: 16 }}>
        <ChartTooltip
          content={
            <ChartTooltipContent
              nameKey="key"
              hideLabel
              formatter={(value, _n, item) => (
                <ValueRow
                  label={config[item?.payload?.key as string]?.label}
                  value={`${formatInt(Number(value))} (${Math.round((100 * Number(value)) / total)}%)`}
                />
              )}
            />
          }
        />
        <Pie
          isAnimationActive={animate}
          animationDuration={600}
          data={data}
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
              <text
                x={p.x}
                y={p.y}
                textAnchor={p.textAnchor as "start" | "middle" | "end"}
                dominantBaseline="central"
                className="fill-muted-foreground text-[11px] tabular-nums"
              >
                {row?.label} {Math.round((100 * Number(row?.value ?? 0)) / total)}%
              </text>
            )
          }}
        >
          {data.map((d) => (
            <Cell key={d.key} fill={d.fill} />
          ))}
        </Pie>
        {donut && centerLabel && (
          <text x="50%" y="50%" textAnchor="middle" dominantBaseline="middle">
            <tspan x="50%" dy="-0.35em" className="fill-foreground text-2xl font-semibold tabular-nums">
              {formatInt(total)}
            </tspan>
            <tspan x="50%" dy="1.9em" className="fill-muted-foreground text-xs">
              {centerLabel}
            </tspan>
          </text>
        )}
      </PieChart>
    )
  } else {
    const { data, currency, ck, tk, rk } = plot
    const hatchId = `hatch-${currency}`
    chart = (
      <ComposedChart data={data} margin={{ left: 4, right: 12, top: 8 }} barGap={3} accessibilityLayer>
        <defs>
          <HatchPattern id={hatchId} color="var(--chart-4)" />
        </defs>
        {GRID}
        <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} tick={TICK} />
        <YAxis
          tickLine={false}
          axisLine={false}
          width={64}
          tick={TICK}
          tickFormatter={(v) => formatMoney(v, undefined, { compact: true })}
        />
        <ChartTooltip
          cursor={{ fill: "var(--muted)" }}
          content={
            <ChartTooltipContent
              formatter={(value, name) => <ValueRow label={config[name as string]?.label} value={formatMoney(Number(value), currency)} />}
            />
          }
        />
        <Bar isAnimationActive={animate} animationDuration={600} dataKey={ck} stackId="m" fill={`var(--color-${ck})`} maxBarSize={28} />
        <Bar
          isAnimationActive={animate}
          animationDuration={600}
          dataKey={rk}
          stackId="m"
          fill={`url(#${hatchId})`}
          stroke="var(--chart-4)"
          strokeWidth={1}
          radius={[6, 6, 0, 0]}
          maxBarSize={28}
        />
        <Line
          isAnimationActive={animate}
          animationDuration={600}
          dataKey={tk}
          type="stepAfter"
          stroke={`var(--color-${tk})`}
          strokeWidth={2}
          dot={false}
          activeDot={{ r: 4 }}
          strokeDasharray="5 4"
          connectNulls={false}
        />
      </ComposedChart>
    )
  }

  return (
    <ChartContainer config={config} className={className} style={style}>
      {chart}
    </ChartContainer>
  )
}
