"use client"

import { createContext, useContext, type ComponentProps, type HTMLAttributes } from "react"
import { Card } from "@/components/ui/card"
import { GlassCard } from "@/components/liquid-glass/glass-card"
import { cn } from "@/lib/utils"

const GlassContext = createContext(false)

/**
 * Meptor liquid-glass surface: the vendored GlassCard (see src/components/liquid-glass, MIT, copied verbatim)
 * with the same layout contract as the shadcn Card (gap / padding from --card-spacing) and a subtle teal tint.
 * Without WebGL2 it keeps its CSS frosted look, so it never renders worse than a plain card.
 */
export function GlassPanel({ className, children, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <GlassCard
      data-slot="card"
      tint={0.15}
      blur={3}
      live
      optics={{ borderColor: "#d9f0ee" }}
      className={cn(
        "group/card flex flex-col gap-(--card-spacing) overflow-hidden rounded-3xl py-(--card-spacing) text-sm text-card-foreground [--card-spacing:--spacing(4)] md:[--card-spacing:--spacing(5)]",
        className
      )}
      {...rest}
    >
      {children}
    </GlassCard>
  )
}

/**
 * Wraps the dashboard: turns every SurfaceCard inside into glass and lays Meptor-teal light behind the page
 * (a fixed layer, so it also sits behind the glass sidebar). Glass only looks like glass when there is colour to bend.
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

/** A shadcn Card everywhere, liquid glass when rendered inside a GlassStage (the dashboard). */
export function SurfaceCard(props: ComponentProps<typeof Card>) {
  const glass = useContext(GlassContext)
  return glass ? <GlassPanel {...(props as HTMLAttributes<HTMLDivElement>)} /> : <Card {...props} />
}
