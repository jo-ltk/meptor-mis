import { LottieAnimation, type MascotPlay } from "@/components/fun/lottie"
import { cn } from "@/lib/utils"

/** The animations in public/lottie and how each one sits in its tile. */
export const MASCOTS = {
  "curious-ghost": { zoom: 2.6, wide: true },
  "loafing-cat": { zoom: 1.35 },
  "coffee-horse": {},
  "laughing-cat": {},
  "music-frog": {},
  "think-about-it": { wide: true },
  "running-cat": {},
} as const

export type MascotName = keyof typeof MASCOTS

/** A small character for a moment in the app (empty lists, success, errors). `size` is the tile in px; `plain` drops the warm tile behind it. */
export function Mascot({
  name,
  size = 96,
  plain = false,
  play,
  className,
}: {
  name: MascotName
  size?: number
  plain?: boolean
  play?: MascotPlay
  className?: string
}) {
  const m: { zoom?: number; wide?: boolean } = MASCOTS[name]
  return (
    <span
      aria-hidden
      style={{ width: size, height: size }}
      className={cn("relative grid shrink-0 place-items-center overflow-hidden rounded-2xl", !plain && "mascot-tile p-1.5", className)}
    >
      <span className="grid size-full place-items-center" style={m.zoom ? { transform: `scale(${m.zoom})` } : undefined}>
        <LottieAnimation name={name} play={play} className={m.wide ? "w-full" : "size-full overflow-hidden"} />
      </span>
    </span>
  )
}
