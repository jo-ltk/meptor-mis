"use client"

import type { ComponentProps } from "react"
import { Tooltip as TooltipRoot, TooltipContent as TooltipPopup, TooltipTrigger } from "@ui-sdk/react/tooltip"
import { POPUP_MOTION } from "@/components/sdk/styles"
import { cn } from "@/lib/utils"

function Tooltip(props: ComponentProps<typeof TooltipRoot>) {
  return <TooltipRoot delay={0} {...props} />
}

function TooltipContent({ className, side = "top", sideOffset = 6, ...props }: ComponentProps<typeof TooltipPopup>) {
  return (
    <TooltipPopup
      side={side}
      sideOffset={sideOffset}
      className={cn("z-[80] m-0 max-w-xs rounded-md bg-popover px-3 py-1.5 text-xs text-popover-foreground", POPUP_MOTION, className)}
      {...props}
    />
  )
}

export { Tooltip, TooltipTrigger, TooltipContent }
