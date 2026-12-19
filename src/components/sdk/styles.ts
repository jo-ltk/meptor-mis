import { cn } from "@/lib/utils"

/**
 * Shared Meptor class recipes for the remaining ui-sdk parts and plain elements. Plain module (no "use client")
 * so server components can use them too. Buttons use `buttonVariants` from @/components/ui/button.
 */
export const FOCUS =
  "outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"

export const POPUP_MOTION =
  "origin-(--transform-origin) transition-[opacity,scale] duration-150 data-starting-style:scale-96 data-starting-style:opacity-0 data-ending-style:scale-96 data-ending-style:opacity-0 motion-reduce:transition-none"

export const POPUP = cn("z-[80] m-0 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-pop", POPUP_MOTION)

export const MENU_ITEM =
  "flex cursor-default items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm outline-none select-none data-highlighted:bg-accent data-disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground"

export const MENU_LABEL = "px-2.5 pt-1.5 pb-1 text-overline text-muted-foreground uppercase"

export const INPUT =
  "h-9 w-full min-w-0 rounded-md border border-input bg-card px-3 hover:border-input-hover text-sm text-foreground transition-colors placeholder:text-muted-foreground disabled:opacity-50 aria-invalid:border-destructive " +
  FOCUS
