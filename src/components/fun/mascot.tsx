"use client"

import { useRef } from "react"
import { celebrateAt } from "@/components/fun/fx"
import { LottieAnimation } from "@/components/fun/lottie"
import { cn } from "@/lib/utils"

/** The animations in public/lottie and how each one sits in its tile. */
export const MASCOTS = {
  "curious-ghost": { label: "A little ghost looking around", zoom: 2.6, wide: true },
  "loafing-cat": { label: "A cat taking a nap", zoom: 1.35 },
  "coffee-horse": { label: "A horse sipping coffee" },
  "laughing-cat": { label: "A cat laughing" },
  "music-frog": { label: "A frog with a music player" },
  "think-about-it": { label: "A man tapping his head", wide: true },
  "running-cat": { label: "A cat running" },
} as const

export type MascotName = keyof typeof MASCOTS

/**
 * A small animated character for a moment in the app (empty lists, loading, success, errors, the sidebar).
 * Pressing it gives a little dot burst. `size` is the tile in px; `plain` drops the warm tile behind it.
 */
export function Mascot({
  name,
  size = 96,
  plain = false,
  decorative = false,
  className,
}: {
  name: MascotName
  size?: number
  plain?: boolean
  /** Inside a link or a toast: a picture, not a button. */ decorative?: boolean
  className?: string
}) {
  const m: { label: string; zoom?: number; wide?: boolean } = MASCOTS[name]
  const ref = useRef<HTMLButtonElement>(null)
  const inner = (
    <span className="grid size-full place-items-center" style={m.zoom ? { transform: `scale(${m.zoom})` } : undefined}>
      <LottieAnimation name={name} className={m.wide ? "w-full" : "size-full overflow-hidden"} />
    </span>
  )
  const box = cn("relative grid shrink-0 place-items-center overflow-hidden rounded-2xl", plain ? "" : "mascot-tile p-1.5", className)
  if (decorative) {
    return (
      <span aria-hidden style={{ width: size, height: size }} className={box}>
        {inner}
      </span>
    )
  }
  return (
    <button
      ref={ref}
      type="button"
      aria-label={m.label}
      onClick={() => celebrateAt(ref.current)}
      style={{ width: size, height: size }}
      className={cn(box, "cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-ring")}
    >
      {inner}
    </button>
  )
}
