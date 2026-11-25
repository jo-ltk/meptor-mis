"use client"

import { useRef, useState, useSyncExternalStore, type PointerEvent } from "react"
import { GlassCard } from "@/components/liquid-glass/glass-card"

/* A live clock: re-renders every 15 s; the server renders placeholders (the time is only known in the browser). */
function subscribeClock(onChange: () => void) {
  const id = window.setInterval(onChange, 15_000)
  return () => window.clearInterval(id)
}
const minuteNow = () => Math.floor(Date.now() / 60_000)

const LENS_W = 124
const LENS_H = 64

/**
 * The "glass pebble": a slow Meptor-teal aurora drifts inside a small pane at the foot of the sidebar,
 * and a liquid-glass lens with the time and date floats over it. Drag the lens around to watch it bend
 * the colour beneath. Purely decorative; hidden when the sidebar is collapsed to icons.
 */
export function SidebarGlassWidget() {
  const minute = useSyncExternalStore(subscribeClock, minuteNow, () => null)
  const now = minute === null ? null : new Date(minute * 60_000)
  const time = now ? now.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }) : "--:--"
  const date = now ? now.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" }) : " "

  const pane = useRef<HTMLDivElement>(null)
  const drag = useRef<{ dx: number; dy: number } | null>(null)
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null)

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    drag.current = { dx: e.clientX - box.left, dy: e.clientY - box.top }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const p = pane.current?.getBoundingClientRect()
    if (!drag.current || !p) return
    const x = Math.min(Math.max(e.clientX - p.left - drag.current.dx, 4), p.width - LENS_W - 4)
    const y = Math.min(Math.max(e.clientY - p.top - drag.current.dy, 4), p.height - LENS_H - 4)
    setPos({ x, y })
  }
  const onUp = () => {
    drag.current = null
  }

  return (
    <div className="px-1 pb-1 group-data-[collapsible=icon]:hidden print:hidden">
      <div ref={pane} className="glass-aurora relative h-28 overflow-hidden rounded-2xl border border-border/60">
        {/* Teal ribbons for the glass to bend: plain gradients, so the glass snapshot can read them. */}
        <span aria-hidden className="glass-aurora-ribbon pointer-events-none absolute inset-x-0 top-1/2 h-6 -translate-y-1/2" />
        <GlassCard
          live
          tint={0.12}
          blur={1.5}
          optics={{ borderColor: "#e6f5f3" }}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          title="Drag the glass"
          className="absolute flex cursor-grab touch-none flex-col items-center justify-center rounded-2xl select-none active:cursor-grabbing"
          style={{
            width: LENS_W,
            height: LENS_H,
            left: pos ? pos.x : `calc(50% - ${LENS_W / 2}px)`,
            top: pos ? pos.y : `calc(50% - ${LENS_H / 2}px)`,
          }}
        >
          <span className="text-lg leading-none font-semibold tracking-tight tabular-nums" suppressHydrationWarning>
            {time}
          </span>
          <span className="mt-1 text-[11px] leading-none opacity-75" suppressHydrationWarning>
            {date}
          </span>
        </GlassCard>
      </div>
    </div>
  )
}
