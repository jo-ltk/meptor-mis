"use client"

import { Separator as SeparatorPrimitive } from "@ui-sdk/react/separator"
import { cn } from "@/lib/utils"

/**
 * Meptor separator on the UI SDK primitive (shadcn phase-out: this wrapper keeps the old
 * `@/components/ui/separator` API and classes, so callers do not change). The SDK sets
 * `data-orientation`; `data-horizontal` / `data-vertical` are kept for existing CSS selectors
 * (e.g. button-group) that were written against the Base UI attributes.
 */
function Separator({ className, orientation = "horizontal", ...props }: React.ComponentProps<typeof SeparatorPrimitive>) {
  return (
    <SeparatorPrimitive
      data-slot="separator"
      orientation={orientation}
      {...(orientation === "horizontal" ? { "data-horizontal": "" } : { "data-vertical": "" })}
      className={cn(
        "shrink-0 bg-border data-horizontal:h-px data-horizontal:w-full data-vertical:w-px data-vertical:self-stretch",
        className,
      )}
      {...props}
    />
  )
}

export { Separator }
