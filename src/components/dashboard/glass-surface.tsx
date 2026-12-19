"use client"

import { createContext, useContext, type ComponentProps, type HTMLAttributes } from "react"
import { Card } from "@/components/ui/card"
import { FrostedCard } from "@/components/frosted-card"
import { cn } from "@/lib/utils"

const GlassContext = createContext(false)

/**
 * Meptor frosted-glass surface (CSS backdrop blur, see components/frosted-card) with the same layout contract as
 * the shadcn Card (gap / padding from --card-spacing) and a subtle teal rim.
 */
export function GlassPanel({ className, children, tint = 0.15, ...rest }: HTMLAttributes<HTMLDivElement> & { tint?: number }) {
  return (
    <FrostedCard
      data-slot="card"
      tint={tint}
      blur={3}
      rim={{ color: "color-mix(in srgb, var(--primary) 14%, white)" }}
      className={cn(
        // Solid white (card colour in dark mode) so dashboard cards stand out from the tinted backdrop; callers may override.
        "group/card flex flex-col gap-(--card-spacing) overflow-hidden rounded-3xl bg-card py-(--card-spacing) text-sm text-card-foreground [--card-spacing:--spacing(4)] md:[--card-spacing:--spacing(5)]",
        className,
      )}
      {...rest}
    >
      {children}
    </FrostedCard>
  )
}

/**
 * Wraps the dashboard: turns every SurfaceCard inside into frosted glass and lays Meptor-teal light behind the page
 * (a fixed layer, so it also sits behind the glass sidebar). Frosted glass only reads as glass with colour behind it.
 */
export function GlassStage({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <GlassContext.Provider value={true}>
      <div className={cn("relative isolate flex min-w-0 flex-1 flex-col", className)}>
        <div aria-hidden className="glass-backdrop pointer-events-none fixed inset-0 -z-10 print:hidden" />
        {children}
      </div>
    </GlassContext.Provider>
  )
}

/** A shadcn Card everywhere, frosted glass when rendered inside a GlassStage (the dashboard). */
export function SurfaceCard({
  tint,
  ...props
}: ComponentProps<typeof Card> & { /** Glass tint (0–1) when inside a GlassStage. */ tint?: number }) {
  const glass = useContext(GlassContext)
  return glass ? <GlassPanel tint={tint} {...(props as HTMLAttributes<HTMLDivElement>)} /> : <Card {...props} />
}
