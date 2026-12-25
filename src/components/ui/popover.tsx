"use client"

import type { ComponentProps } from "react"
import { Popover as PopoverRoot, PopoverContent as PopoverPopup, PopoverTrigger } from "@ui-sdk/react/popover"
import { POPUP } from "@/components/sdk/styles"
import { useOpen } from "@/lib/use-open"
import { cn } from "@/lib/utils"

function Popover({ onOpenChange, ...props }: ComponentProps<typeof PopoverRoot>) {
  return <PopoverRoot {...useOpen(onOpenChange)} {...props} />
}

function PopoverContent({ className, sideOffset = 4, collisionPadding = 8, ...props }: ComponentProps<typeof PopoverPopup>) {
  return (
    <PopoverPopup
      sideOffset={sideOffset}
      collisionPadding={collisionPadding}
      className={cn(POPUP, "flex w-72 max-w-[calc(100vw-1rem)] flex-col gap-2.5 p-2.5 text-sm outline-hidden", className)}
      {...props}
    />
  )
}

export { Popover, PopoverContent, PopoverTrigger }
