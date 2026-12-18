import type { CSSProperties, HTMLAttributes, ReactNode } from "react"
import { cn } from "@/lib/utils"

export type FrostedCardProps = {
  children?: ReactNode
  /** How much white (black in dark mode) covers the backdrop, 0–1. */
  tint?: number
  /** Backdrop blur in px. */
  blur?: number
  /** Rim line colour (default white); 0 alpha hides it while keeping the 1px border box. */
  rim?: { color?: string; alpha?: number }
  className?: string
} & Omit<HTMLAttributes<HTMLDivElement>, "children" | "className">

// Two soft layers under the card, so it reads the same at every size.
const SHADOW = "0 16.5px 36px rgba(0, 0, 0, 0.08), 0 26.4px 55.9px rgba(0, 0, 0, 0.08)"

/**
 * Frosted glass in plain CSS (backdrop-filter): the look the former WebGL liquid glass had, without its per-frame
 * DOM snapshots, shader compiles and canvas uploads. Takes `rounded-*` / position utilities from `className`.
 */
export function FrostedCard({ children, tint = 0.7, blur = 5, rim, className = "", style, ...rest }: FrostedCardProps) {
  const corners = /(^|\s)!?rounded-/.test(className) ? "" : "rounded-[28px]"
  const positioned = /(^|\s)!?(absolute|fixed|sticky|static)(\s|$)/.test(className) ? "" : "relative"
  const alpha = rim?.alpha ?? 0.6
  const vars = {
    "--glass-card-tint": `${Math.min(1, Math.max(0, tint)) * 100}%`,
    "--glass-card-blur": `${Math.max(0, blur)}px`,
    "--frost-rim": alpha > 0 ? `color-mix(in srgb, ${rim?.color ?? "#ffffff"} ${alpha * 100}%, transparent)` : "transparent",
    "--frost-rim-dark": alpha > 0 ? `color-mix(in srgb, ${rim?.color ?? "#ffffff"} 25%, transparent)` : "transparent",
  } as CSSProperties
  return (
    <div
      className={cn(
        corners,
        positioned,
        "isolate border border-(--frost-rim) bg-white/(--glass-card-tint) text-neutral-900 backdrop-blur-(--glass-card-blur) dark:border-(--frost-rim-dark) dark:bg-black/(--glass-card-tint) dark:text-white",
        className,
      )}
      style={{ ...vars, ...style }}
      {...rest}
    >
      <span aria-hidden className="pointer-events-none absolute inset-0 rounded-[inherit]" style={{ zIndex: -2, boxShadow: SHADOW }} />
      {children}
    </div>
  )
}
