import { cn } from "@/lib/utils"

/**
 * Shared Meptor class recipes for ui-sdk parts and plain elements. Plain module (no "use client") so server
 * components can style links and inputs the same way as client buttons.
 */
export const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"

export const POPUP_MOTION =
  "origin-(--transform-origin) transition-[opacity,scale] duration-150 data-starting-style:scale-96 data-starting-style:opacity-0 data-ending-style:scale-96 data-ending-style:opacity-0 motion-reduce:transition-none"

export const POPUP = cn("z-50 m-0 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-pop", POPUP_MOTION)

export const MENU_ITEM =
  "flex cursor-default items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm outline-none select-none data-highlighted:bg-accent data-disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground"

export const MENU_LABEL = "px-2.5 pt-1.5 pb-1 text-overline text-muted-foreground uppercase"

const BASE =
  "inline-flex shrink-0 items-center justify-center rounded-full border border-transparent bg-clip-padding text-[0.8125rem] font-medium whitespace-nowrap transition-colors duration-150 select-none disabled:pointer-events-none disabled:opacity-50 data-disabled:pointer-events-none data-disabled:opacity-50 aria-busy:pointer-events-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"

const VARIANT = {
  default: "bg-primary text-primary-foreground hover:bg-primary-strong data-open:bg-primary-strong",
  outline: "border-input bg-card text-foreground hover:bg-accent hover:text-accent-foreground data-open:bg-accent",
  secondary: "bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklab,var(--secondary),var(--foreground)_6%)]",
  ghost: "hover:bg-accent hover:text-accent-foreground data-open:bg-accent",
  destructive: "bg-destructive text-destructive-foreground hover:bg-[color-mix(in_oklab,var(--destructive),var(--foreground)_14%)] focus-visible:ring-destructive",
  link: "h-auto! rounded-sm px-0! text-primary underline underline-offset-4 hover:text-primary-strong",
} as const

const SIZE = {
  default: "h-9 gap-1.5 px-4",
  sm: "h-8 gap-1.5 px-3",
  lg: "h-10 gap-2 px-5 text-sm",
  icon: "size-9",
  "icon-sm": "size-8",
} as const

export type ButtonVariant = keyof typeof VARIANT
export type ButtonSize = keyof typeof SIZE

/** Button look for <button>, ui-sdk Button and links. */
export function buttonClass({ variant = "default", size = "default", className }: { variant?: ButtonVariant; size?: ButtonSize; className?: string } = {}) {
  return cn(BASE, FOCUS, VARIANT[variant], SIZE[size], className)
}

export const INPUT =
  "h-9 w-full min-w-0 rounded-md border border-input bg-card px-3 hover:border-input-hover text-sm text-foreground transition-colors placeholder:text-muted-foreground disabled:opacity-50 aria-invalid:border-destructive " +
  FOCUS
