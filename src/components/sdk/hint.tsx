"use client"

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

/**
 * Tooltip on shadcn/Base UI. The trigger renders a native button, so it must not contain other
 * interactive elements.
 */
export function Hint({
  children,
  content,
  label,
  className,
  side = "top",
}: {
  children: React.ReactNode
  content: React.ReactNode
  /** Accessible name when the trigger has no text (e.g. an icon). */
  label?: string
  className?: string
  side?: "top" | "bottom" | "left" | "right"
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        delay={250}
        aria-label={label}
        className={cn("rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2", className)}
      >
        {children}
      </TooltipTrigger>
      <TooltipContent
        hideArrow
        side={side}
        sideOffset={6}
        className="z-50 m-0 block max-w-[280px] rounded-md bg-popover px-3 py-2 text-caption text-popover-foreground shadow-pop"
      >
        {content}
      </TooltipContent>
    </Tooltip>
  )
}
