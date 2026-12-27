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
    <Collapsible defaultOpen={defaultOpen} open={open} onOpenChange={onOpenChange} id={id} className={cn("group/disclosure", className)}>
      <CollapsibleTrigger className="group/open flex w-full items-center gap-3 rounded-md py-4 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/45">
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="flex flex-wrap items-center gap-2 text-card-title text-foreground">
            {title}
            {badges}
          </span>
          {summary && <span className="text-body-sm text-muted-foreground">{summary}</span>}
        </span>
        <span data-print="hide" className="shrink-0 text-body-sm text-muted-foreground transition-colors group-hover/open:text-foreground">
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
        <div className="grid gap-4 pb-4">{children}</div>
      </CollapsiblePanel>
    </Collapsible>
  )
}
