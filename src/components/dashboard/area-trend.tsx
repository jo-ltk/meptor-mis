"use client"

import { useId, useRef, useState } from "react"
import { monotonePath } from "@/lib/monotone-path"
import { cn } from "@/lib/utils"

/** One month: its short name, its full name, and each series as a number to draw and a text to read. */
export type TrendPoint = { label: string; name: string; values: number[]; texts: string[] }

const HEIGHT = 100
/** Room above the highest point, so its dot is not cut. */
const TOP = 6
const LOOK = [
  { line: "stroke-chart-1", dot: "bg-chart-1" },
  { line: "stroke-chart-1/35", dot: "bg-chart-1/35" },
]

/** A small area chart for at most two series, in plain SVG: it is in the page's first HTML, and a finger or mouse on it shows a month. */
export function AreaTrend({ points, series, label }: { points: TrendPoint[]; series: string[]; label: string }) {
  const id = useId()
  const box = useRef<HTMLDivElement>(null)
  const tip = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState<number | null>(null)
  const [left, setLeft] = useState(0)
  const max = Math.max(...points.flatMap((p) => p.values), 1)
  const x = (i: number) => (points.length > 1 ? (i / (points.length - 1)) * 100 : 50)
  const y = (v: number) => HEIGHT - (Math.max(0, v) / max) * (HEIGHT - TOP)
  const paths = series.map((_, s) => monotonePath(points.map((p, i) => [x(i), y(p.values[s])] as const)))

  const show = (i: number) => {
    const width = box.current?.clientWidth ?? 0
    const half = (tip.current?.offsetWidth ?? 160) / 2
    setAt(i)
    setLeft(Math.min(Math.max((x(i) / 100) * width, half - 12), width - half + 12))
  }
  const follow = (e: React.PointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect()
    show(Math.min(points.length - 1, Math.max(0, Math.round(((e.clientX - r.left) / r.width) * (points.length - 1)))))
  }
  const now = at === null ? null : points[at]
  return (
    <div className="flex flex-1 flex-col px-3">
      <div
        ref={box}
        role="group"
        aria-label={`${label}. Use the left and right arrow keys to read each month.`}
        tabIndex={0}
        className="relative min-h-44 flex-1 touch-pan-y rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/45 md:min-h-52"
        onPointerMove={follow}
        onPointerDown={follow}
        onPointerLeave={() => setAt(null)}
        onBlur={() => setAt(null)}
        onKeyDown={(e) => {
          const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0
          if (!step) return
          e.preventDefault()
          show(at === null ? points.length - 1 : Math.min(points.length - 1, Math.max(0, at + step)))
        }}
      >
        <svg aria-hidden viewBox={`0 0 100 ${HEIGHT}`} preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible">
          <defs>
            <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="var(--aqua)" stopOpacity={0.6} />
              <stop offset="1" stopColor="var(--aqua)" stopOpacity={0.04} />
            </linearGradient>
          </defs>
          {[0, 1 / 3, 2 / 3, 1].map((part) => (
            <line
              key={part}
              x1={0}
              x2={100}
              y1={TOP + part * (HEIGHT - TOP)}
              y2={TOP + part * (HEIGHT - TOP)}
              className="stroke-border"
              vectorEffect="non-scaling-stroke"
            />
          ))}
          <path d={`${paths[0]}L100,${HEIGHT}L0,${HEIGHT}Z`} fill={`url(#${id})`} />
          {paths
            .map((d, s) => (
              <path
                key={s}
                d={d}
                fill="none"
                strokeWidth={2}
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
                className={LOOK[s].line}
              />
            ))
            .reverse()}
        </svg>
        <span aria-hidden className="pointer-events-none absolute -inset-x-1 -inset-y-1 overflow-hidden">
          <span className="chart-cover absolute inset-0 bg-card" />
        </span>
        {now &&
          now.values.map((v, s) => (
            <span
              key={s}
              aria-hidden
              className="pointer-events-none absolute inset-0 transition-transform motion-reduce:transition-none"
              style={{ transform: `translate(${x(at!)}%, ${(y(v) / HEIGHT) * 100}%)` }}
            >
              <span className={cn("absolute -top-1 -left-1 size-2 rounded-full ring-2 ring-card", LOOK[s].dot)} />
            </span>
          ))}
        <div
          ref={tip}
          role="status"
          className={cn(
            "pointer-events-none absolute top-0 left-0 z-10 grid w-max min-w-40 gap-1.5 rounded-lg border border-border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-pop transition-[transform,opacity] motion-reduce:transition-opacity",
            !now && "opacity-0",
          )}
          style={{ transform: `translate(calc(${left}px - 50%), -0.5rem)` }}
        >
          {now && (
            <>
              <span className="font-medium">{now.name}</span>
              {series.map((name, s) => (
                <span key={name} className="flex items-center gap-2">
                  <span aria-hidden className={cn("size-2 rounded-full", LOOK[s].dot)} />
                  <span className="text-muted-foreground">{name}</span>
                  <span className="ml-auto pl-3 font-medium tabular-nums">{now.texts[s]}</span>
                </span>
              ))}
            </>
          )}
        </div>
      </div>
      <div aria-hidden className="relative mt-2 h-4 text-caption text-muted-foreground">
        {points.map((p, i) => (
          <span
            key={p.name}
            className={cn("absolute -translate-x-1/2", points.length > 8 && i % 2 === 1 && "max-sm:hidden")}
            style={{ left: `${x(i)}%` }}
          >
            {p.label}
          </span>
        ))}
      </div>
    </div>
  )
}
