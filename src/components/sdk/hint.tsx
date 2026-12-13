"use client"

import { Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/react/tooltip"
import { cn } from "@/lib/utils"
import { POPUP_MOTION } from "./styles"

/**
 * Tooltip on ui-sdk. `toggleable` lets touch users tap the trigger to open it. The trigger renders a native
 * button, so it must not contain other interactive elements.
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
    <Tooltip toggleable delay={250}>
      <TooltipTrigger aria-label={label} className={cn("rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2", className)}>
        {children}
      </TooltipTrigger>
      <TooltipContent side={side} sideOffset={6} className={cn("z-50 m-0 max-w-[280px] rounded-md bg-foreground px-3 py-2 text-caption text-background shadow-pop", POPUP_MOTION)}>
        {content}
      </TooltipContent>
    </Tooltip>
  )
}
