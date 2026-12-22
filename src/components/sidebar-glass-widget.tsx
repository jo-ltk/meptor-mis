"use client"

import { useRef, useState, useSyncExternalStore, type PointerEvent } from "react"
import { FrostedCard } from "@/components/frosted-card"
import { Mascot } from "@/components/fun/mascot"
import { DEFAULT_TIME_ZONE, formatDate, hourInTimeZone } from "@/lib/dates"

/* A live clock: re-renders every 15 s; the server renders placeholders (the time is only known in the browser). */
function subscribeClock(onChange: () => void) {
  const id = window.setInterval(onChange, 15_000)
  return () => window.clearInterval(id)
}
const minuteNow = () => Math.floor(Date.now() / 60_000)

const LENS_W = 112
const LENS_H = 52
// Not shown at all unless the screen is tall: the footer pane shrinks the nav's scroll area, and on
// ordinary laptop heights it hid the last menu items behind a scroll nobody noticed.

/**
 * The "glass pebble": a slow Meptor-teal aurora drifts inside a small pane at the foot of the sidebar,
 * and a frosted-glass lens with the time and date floats over it (drag it around). Purely decorative; hidden when the sidebar is collapsed to icons.
 */
export function SidebarGlassWidget() {
  const minute = useSyncExternalStore(subscribeClock, minuteNow, () => null)
  const now = minute === null ? null : new Date(minute * 60_000)
  // IST, like every other date/time in the app — the browser zone made this clock disagree with the greeting.
  const time = now ? now.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: DEFAULT_TIME_ZONE }) : "--:--"
  const date = now
    ? `${now.toLocaleDateString("en-IN", { weekday: "short", timeZone: DEFAULT_TIME_ZONE })}, ${formatDate(now)}`
    : "\u00a0"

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
    <div className="px-1 pb-1 group-data-[collapsible=icon]:hidden [@media(max-height:1024px)]:hidden print:hidden">
      <div ref={pane} className="glass-aurora relative h-20 overflow-hidden rounded-2xl border border-border/60 max-lg:hidden">
        {/* Ribbons for the glass to bend: plain gradients, so the glass snapshot can read them. */}
        <span aria-hidden className="glass-aurora-ribbon pointer-events-none absolute inset-x-0 top-1/2 h-6 -translate-y-1/2" />
        {/* The coffee horse peeks in from the corner; its line follows the time of day. */}
        <div
          className="absolute bottom-0 left-0.5 z-0 flex flex-col items-center"
          title={
            now
              ? hourInTimeZone(DEFAULT_TIME_ZONE, now) < 12
                ? "Coffee time ☕"
                : hourInTimeZone(DEFAULT_TIME_ZONE, now) < 17
                  ? "Keep going 💪"
                  : "Almost done for today 🌙"
              : undefined
          }
        >
          <Mascot name="coffee-horse" size={40} plain />
        </div>
        <FrostedCard
          tint={0.12}
          blur={1.5}
          rim={{ color: "color-mix(in srgb, var(--primary) 9%, white)" }}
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
          <span className="text-base leading-none font-semibold tracking-tight tabular-nums" suppressHydrationWarning>
            {time}
          </span>
          <span className="mt-1 text-[11px] leading-none opacity-75" suppressHydrationWarning>
            {date}
          </span>
        </FrostedCard>
      </div>
    </div>
  )
}
