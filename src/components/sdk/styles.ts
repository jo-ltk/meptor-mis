import { cn } from "@/lib/utils"

/**
 * Shared Meptor class recipes for the remaining ui-sdk parts and plain elements. Plain module (no "use client")
 * so server components can use them too. Buttons use `buttonVariants` from @/components/ui/button.
 */
export const FOCUS = "outline-none focus-visible:ring-3 focus-visible:ring-ring/45"

/** The dimmed page behind a popup. */
export const BACKDROP = "fixed inset-0 z-50 bg-scrim motion-backdrop"

/** Every popup: in the middle of a laptop screen; on a phone a sheet at the bottom edge, above the keyboard (--kb, keyboard-inset.tsx). */
export const DIALOG = cn(
  "fixed z-50 m-0 max-w-none border border-border bg-popover text-popover-foreground shadow-pop outline-none",
  "max-sm:inset-x-0 max-sm:top-auto max-sm:bottom-(--kb,0px) max-sm:max-h-[calc(100dvh-var(--kb,0px)-1.5rem)] max-sm:w-full max-sm:rounded-t-2xl max-sm:rounded-b-none max-sm:motion-sheet",
  "sm:top-1/2 sm:left-1/2 sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl sm:motion-popup",
)

/** Tabs and saved views: a soft track with a marker in the theme colour that glides to the selected one (<GlidePill/> first in the track). */
export const TAB_LIST =
  "tab-list relative inline-flex max-w-full gap-1 overflow-x-auto overscroll-x-contain rounded-full bg-secondary p-1 [scrollbar-width:none] max-sm:rounded-2xl"
export const TAB =
  "relative inline-flex h-9 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-full px-3.5 text-label whitespace-nowrap text-muted-foreground transition-colors outline-none select-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/45 focus-visible:ring-inset sm:h-8 max-sm:h-11 aria-selected:text-foreground aria-[current=page]:text-foreground"

/** Phones: the name of a row is itself 44px high, not only its press area, and takes no extra room. */
export const NAME_TAP = "max-sm:-my-3 max-sm:py-3"

/** Previous or Next with nowhere to go: no box, so it cannot be taken for a button that works. */
export const PAGER_OFF = "pointer-events-none border-transparent bg-transparent text-muted-foreground opacity-50 shadow-none"

export const POPUP_MOTION = "motion-menu"

export const POPUP = cn("z-[80] m-0 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-pop", POPUP_MOTION)

export const MENU_ITEM =
  "flex cursor-default items-center gap-2.5 rounded-sm px-2.5 py-1.5 text-sm outline-none select-none data-highlighted:bg-accent data-disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground"

export const MENU_LABEL = "px-2.5 pt-1.5 pb-1 text-caption text-muted-foreground"

export const INPUT =
  "h-9 w-full min-w-0 rounded-md border border-input bg-card px-3 hover:border-input-hover text-sm text-foreground transition-colors placeholder:text-muted-foreground disabled:opacity-50 aria-invalid:border-destructive " +
  FOCUS
