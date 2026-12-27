"use client"

import { ChevronDownIcon } from "lucide-react"
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@ui-sdk/react/collapsible"
import { cn } from "@/lib/utils"

/**
 * Progressive disclosure for secondary report content. The header always shows a title,
 * a one-line summary and optional badges, so collapsed content never hides that something needs attention.
 */
export function Disclosure({
  title,
  summary,
  icon,
  hue = 195,
  badges,
  defaultOpen = false,
  open,
  onOpenChange,
  lazy = false,
  children,
  className,
  id,
}: {
  title: React.ReactNode
  summary?: React.ReactNode
  /** Makes it a framed card of its own, with this mark on a tile of its colour (`hue`, 0-360). Without it: a plain row inside another card. */
  icon?: React.ReactNode
  hue?: number
  badges?: React.ReactNode
  defaultOpen?: boolean
  /** Set both to open or close it from outside. */
  open?: boolean
  onOpenChange?: (open: boolean) => void
  /** Mount the content only once opened (charts): nothing of it is downloaded or drawn before. Leaves it out of find-in-page and print. */
  lazy?: boolean
  children: React.ReactNode
  className?: string
  id?: string
}) {
  return (
    <Collapsible
      defaultOpen={defaultOpen}
      open={open}
      onOpenChange={onOpenChange}
      id={id}
      style={icon ? ({ "--h": hue } as React.CSSProperties) : undefined}
      className={cn(
        "group/disclosure min-w-0",
        icon && "card-press rounded-xl border border-border bg-card shadow-card data-open:translate-none xl:data-open:col-span-full",
        className,
      )}
    >
      <CollapsibleTrigger
        className={cn(
          "group/open flex w-full cursor-pointer items-center gap-3 rounded-md py-4 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/45",
          icon && "rounded-xl px-4 sm:px-5",
        )}
      >
        {icon && (
          <span aria-hidden className="tint-tile grid size-10 shrink-0 place-items-center rounded-full [&_svg]:size-5">
            {icon}
          </span>
        )}
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="flex flex-wrap items-center gap-2 text-card-title text-foreground">
            {title}
            {badges}
          </span>
          {summary && <span className="text-body-sm text-muted-foreground">{summary}</span>}
        </span>
        <span
          data-print="hide"
          className={cn(
            "shrink-0 text-body-sm text-muted-foreground transition-colors group-hover/open:text-foreground",
            icon && "font-medium text-primary-ink max-sm:sr-only",
          )}
        >
          <span className="group-data-open/disclosure:hidden">Show</span>
          <span className="hidden group-data-open/disclosure:inline">Hide</span>
        </span>
        <ChevronDownIcon
          aria-hidden
          data-print="hide"
          className="size-4 shrink-0 text-muted-foreground transition-transform group-data-open/disclosure:rotate-180 motion-reduce:transition-none"
        />
      </CollapsibleTrigger>
      <CollapsiblePanel
        hiddenUntilFound={!lazy}
        className="transition-opacity data-starting-style:opacity-0"
      >
        <div className={cn("grid gap-4 pb-4", icon && "border-t border-border px-4 pt-4 sm:px-5 sm:pb-5")}>{children}</div>
      </CollapsiblePanel>
    </Collapsible>
  )
}
