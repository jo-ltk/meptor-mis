"use client"

import { useEffect, useRef, useState, useSyncExternalStore, type ComponentProps, type CSSProperties, type PointerEvent } from "react"
import Link from "next/link"
import { Slider, SliderControl, SliderThumb, SliderTrack } from "@ui-sdk/react/slider"
import { CoffeeIcon, type LucideIcon } from "lucide-react"
import { firstName } from "@/components/fun/greeting"
import { buttonVariants } from "@/components/ui/button"
import { DEFAULT_TIME_ZONE, formatLongDate, today as todayIso } from "@/lib/dates"
import { cn } from "@/lib/utils"
import { daylight } from "@/lib/daylight"

/* A live clock; the server renders dawn without a time (it is only known in the browser). */
function subscribeClock(onChange: () => void) {
  const tick = () => {
    if (!document.hidden) onChange()
  }
  const id = window.setInterval(tick, 15_000)
  document.addEventListener("visibilitychange", tick)
  return () => {
    window.clearInterval(id)
    document.removeEventListener("visibilitychange", tick)
  }
}
const minuteNow = () => Math.floor(Date.now() / 60_000)

/** About when the sun rises and sets at the office, in minutes from midnight IST. */
const SUN = { sunrise: 380, sunset: 1100 }

/** "1:05 pm". Written out: the browser's own formatter took 75 ms to get ready on every page. */
const clock = (minute: number) => {
  const hour = Math.floor(minute / 60) % 24
  return `${hour % 12 || 12}:${String(minute % 60).padStart(2, "0")} ${hour < 12 ? "am" : "pm"}`
}
const between = (low: number, value: number, high: number) => Math.min(Math.max(value, low), high)
const CLOUD = "M14 30a10 10 0 0 1 1-20 15 15 0 0 1 28-4 11 11 0 0 1 17 8 8 8 0 0 1 2 16Z"

/** Where the user took the sun: the minute and clouds there, how far it is from its place (px), and that place (it stays put meanwhile). */
type Trip = { minute: number; cloud: number; x: number; y: number; at?: number; height?: number }
type Grip = { x: number; y: number; left: number; right: number; up: number; down: number; from: Trip }

/** A round sun with a face. Its eyes blink, and it looks at the pointer wherever that is on the page. */
function SunFace() {
  const face = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    let frame = 0
    // Written straight to the style, once a frame: the pointer moves far too often to render for it.
    const look = (e: globalThis.PointerEvent) => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const box = face.current?.getBoundingClientRect()
        if (!box?.width) return
        const x = e.clientX - (box.left + box.width / 2)
        const y = e.clientY - (box.top + box.height / 2)
        // Never quite at the edge of the eye, so there is still some movement when the pointer is far away.
        const reach = Math.hypot(x, y) + 140
        face.current!.style.setProperty("--look-x", String(x / reach))
        face.current!.style.setProperty("--look-y", String(y / reach))
      })
    }
    window.addEventListener("pointermove", look, { passive: true })
    return () => {
      window.removeEventListener("pointermove", look)
      cancelAnimationFrame(frame)
    }
  }, [])
  return (
    <>
      <span className="sidebar-scene-aura" />
      <svg viewBox="0 0 150 150" aria-hidden className="sidebar-scene-rays">
        {Array.from({ length: 12 }, (_, i) => (
          <rect
            key={i}
            x={71.75}
            y={i % 2 ? 15 : 11}
            width={6.5}
            height={i % 2 ? 6.5 : 10.5}
            rx={3.25}
            transform={`rotate(${i * 30} 75 75)`}
          />
        ))}
      </svg>
      <span ref={face} className="sidebar-scene-face">
        <svg viewBox="0 0 100 100" aria-hidden className="absolute inset-0">
          <g className="sidebar-scene-craters">
            <circle cx={70} cy={20} r={7} />
            <circle cx={84} cy={36} r={4} />
            <circle cx={22} cy={80} r={5} />
          </g>
          <ellipse cx={29} cy={16} rx={10} ry={5} className="fill-paper" opacity={0.75} transform="rotate(-32 29 16)" />
        </svg>
        <span className="sidebar-scene-features">
          <svg viewBox="0 0 100 100" aria-hidden className="absolute inset-0">
            <g className="stroke-(--face-cheek)" strokeWidth={2.2} strokeLinecap="round" opacity={0.55}>
              <path d="M14 65l2.4-5M19.5 66l2.4-5M25 67l2.4-5" />
              <path d="M72.6 67l2.4-5M78.1 66l2.4-5M83.6 65l2.4-5" />
            </g>
            <path
              className="sidebar-scene-smile stroke-(--face-ink)"
              d="M40 68Q50 78 60 68"
              fill="none"
              strokeWidth={3.6}
              strokeLinecap="round"
            />
            <g className="sidebar-scene-laugh">
              <path d="M39 66Q50 70 61 66Q60 82 50 82Q40 82 39 66Z" className="fill-(--face-ink)" />
              <path d="M44 78Q50 72 56 78Q53 82 50 82Q47 82 44 78Z" className="fill-(--face-tongue)" />
            </g>
          </svg>
          {["left-[20%]", "right-[20%]"].map((side) => (
            <span key={side} className={cn("sidebar-scene-eye", side)}>
              <span className="sidebar-scene-pupil" />
            </span>
          ))}
        </span>
      </span>
    </>
  )
}

/**
 * The room left under the sidebar's pages, as a piece of sky: the light of the hour, a sun, and the next thing
 * to do. The sun can be taken anywhere in the box: sideways changes the light of the hour, far down brings clouds and rain, and a
 * moment later it is back. The clock always tells the real time. It takes the room that is left under the pages; when they are many,
 * it stays at the bottom and they scroll above it.
 * In the phone menu it is only a slim strip: the greeting, the time and a small sun (the pages with work waiting show it themselves there).
 */
export function SidebarScene({
  name,
  next,
}: {
  name: string
  next: { icon: LucideIcon; text: string; link: ComponentProps<typeof Link> } | null
}) {
  const nowMinute = useSyncExternalStore(subscribeClock, minuteNow, () => null)
  const now = nowMinute === null ? null : new Date(nowMinute * 60_000)
  // IST (UTC+5:30), like every other date and time in the app.
  const today = nowMinute === null ? SUN.sunrise : (nowMinute + 330) % 1440

  // On a new page the sky is the one of this hour at once; only later changes fade in.
  const sky = useRef<HTMLElement>(null)
  useEffect(() => {
    const id = setTimeout(() => sky.current?.setAttribute("data-live", ""), 300)
    return () => clearTimeout(id)
  }, [])

  const [trip, setTrip] = useState<Trip | null>(null)
  const grip = useRef<Grip | null>(null)
  const [held, setHeld] = useState(false)
  useEffect(() => {
    if (!trip || held) return
    const back = setTimeout(() => setTrip(null), 3000)
    return () => clearTimeout(back)
  }, [trip, held])

  const minute = trip?.minute ?? today
  const cloud = trip?.cloud ?? 0
  const rain = Math.max(0, (cloud - 0.7) / 0.3)
  const { light, glow, height } = daylight(minute, SUN)
  const hello = today < 300 ? "Good night" : today < 720 ? "Good morning" : today < 1020 ? "Good afternoon" : "Good evening"
  const look = {
    "--light": light,
    "--glow": glow,
    "--cloud": cloud,
    "--rain": rain,
    "--at": trip?.at ?? minute / 1440,
    "--rest": today / 1440,
    "--height": trip?.height ?? height,
    "--x": trip?.x ?? 0,
    "--y": trip?.y ?? 0,
  }

  const take = (e: PointerEvent<HTMLElement>) => {
    const box = e.currentTarget.closest("section")!.getBoundingClientRect()
    const orb = e.currentTarget.getBoundingClientRect()
    const start = { x: 0, y: 0, at: minute / 1440, height, ...trip, minute, cloud }
    // The room on each side, so that every edge of the box can be reached.
    grip.current = {
      x: e.clientX,
      y: e.clientY,
      left: Math.max(orb.left - box.left, 1),
      right: Math.max(box.right - orb.right, 1),
      up: Math.max(orb.top - box.top, 1),
      down: Math.max(box.bottom - orb.bottom, 1),
      from: start,
    }
    setTrip(start)
    setHeld(true)
  }
  const move = (e: PointerEvent) => {
    const g = grip.current
    if (!g) return
    const x = between(-g.left, e.clientX - g.x, g.right)
    const y = between(-g.up, e.clientY - g.y, g.down)
    const { from } = g
    setTrip({
      ...from,
      x: from.x + x,
      y: from.y + y,
      // The left edge is midnight and so is the right one; the top is a clear sky and the bottom rain.
      minute: Math.round(from.minute + (x < 0 ? (x / g.left) * from.minute : (x / g.right) * (1439 - from.minute))),
      cloud: from.cloud + (y < 0 ? (y / g.up) * from.cloud : (y / g.down) * (1 - from.cloud)),
    })
  }
  const drop = (e: PointerEvent<HTMLElement>) => {
    grip.current = null
    // The focus ring is for the keyboard.
    e.currentTarget.querySelector("input")?.blur()
    setHeld(false)
  }

  return (
    <div className="min-h-38 flex-1 [container-type:size] max-lg:mt-auto max-lg:h-18 max-lg:min-h-0 max-lg:flex-none group-data-[collapsible=icon]:min-h-0 print:hidden [@media(max-height:30rem)]:min-h-0">
      <section
        aria-label="Today"
        data-light={light > 0.5 ? "day" : "night"}
        data-held={held || undefined}
        ref={sky}
        style={look as CSSProperties}
        className="sidebar-scene relative mx-2 hidden h-[calc(100%-0.5rem)] overflow-hidden rounded-2xl select-none group-data-[collapsible=icon]:hidden! max-lg:block [@container(min-height:9rem)]:block"
      >
        <div aria-hidden className="absolute inset-0">
          <span className="sidebar-scene-stars" />
          <svg viewBox="0 0 70 32" className="sidebar-scene-cloud top-[42%] w-20 [--from:8cqw]">
            <path d={CLOUD} />
          </svg>
          <svg
            viewBox="0 0 70 32"
            className="sidebar-scene-cloud top-[24%] w-24 [--from:62cqw] [animation-delay:-20s] [animation-duration:44s]"
          >
            <path d={CLOUD} />
          </svg>
          {rain > 0 && <span className="sidebar-scene-rain" />}
        </div>
        <div className="relative px-4 pt-3 max-lg:pt-2.5">
          <p className="m-0 truncate text-xs font-medium [@container(max-height:17rem)]:max-w-[calc(50%+1.5rem)]">
            {hello}, {firstName(name)}
          </p>
          <p className="m-0 h-9 text-kpi tabular-nums max-lg:h-6 max-lg:text-section-title">{now && clock(today)}</p>
          <p className="m-0 h-4 text-xs max-lg:hidden">{now && formatLongDate(todayIso(DEFAULT_TIME_ZONE, now))}</p>
        </div>
        <div className="absolute bottom-3 left-3 max-lg:hidden">
          {next ? (
            <Link
              {...next.link}
              className={cn(
                buttonVariants({ size: "sm" }),
                "group/next h-9 gap-2 rounded-full bg-hero-foreground pr-3.5 pl-1 text-hero shadow-md [text-shadow:none] hover:bg-hero-foreground",
              )}
            >
              <span className="grid size-7 place-items-center rounded-full bg-primary text-primary-foreground">
                <next.icon aria-hidden className="transition-transform group-hover/next:scale-110 motion-reduce:transition-none" />
              </span>
              {next.text}
            </Link>
          ) : (
            <p className="m-0 flex h-9 items-center gap-2 rounded-full bg-hero-foreground px-3.5 text-sm font-medium text-hero shadow-md [text-shadow:none]">
              <CoffeeIcon aria-hidden className="size-4" />
              All caught up
            </p>
          )}
        </div>
        {/* The keyboard moves the hour. The pointer takes the sun itself, so it can go anywhere and not only along the track. */}
        <Slider
          min={0}
          max={1439}
          step={5}
          largeStep={60}
          value={minute}
          format={(value) => clock(value as number)}
          onValueChange={(value, details) => {
            if (details.reason === "step-key") setTrip({ minute: value as number, cloud, x: 0, y: 0 })
            else details.cancel()
          }}
          className="pointer-events-none absolute inset-0"
        >
          {/* The slider captures the pointer here once the sun is taken. */}
          <SliderControl className="absolute inset-0" onPointerMove={move} onPointerUp={drop} onPointerCancel={drop}>
            <SliderTrack className="h-full">
              <SliderThumb aria-label="Move the sun" title="Take me anywhere" className="sidebar-scene-sun" onPointerDown={take}>
                <SunFace />
              </SliderThumb>
            </SliderTrack>
          </SliderControl>
        </Slider>
      </section>
    </div>
  )
}
