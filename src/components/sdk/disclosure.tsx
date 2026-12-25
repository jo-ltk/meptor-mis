"use client"

import { ChevronDownIcon } from "lucide-react"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { cn } from "@/lib/utils"

/**
 * Progressive disclosure for secondary report content (shadcn Collapsible on Base UI). The header always shows a title,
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
    <Collapsible defaultOpen={defaultOpen} open={open} onOpenChange={onOpenChange} id={id} className={cn("group/disclosure rounded-xl border bg-muted/40", className)}>
      <CollapsibleTrigger className="flex w-full items-center gap-3 rounded-xl px-4 py-4 text-left sm:px-5 outline-none transition-colors hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background">
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="flex flex-wrap items-center gap-2 text-card-title text-foreground">
            {title}
            {badges}
          </span>
          {summary && <span className="text-body-sm text-muted-foreground">{summary}</span>}
        </span>
        <span data-print="hide" className="shrink-0 text-body-sm text-muted-foreground">
          <span className="group-data-open/disclosure:hidden">Show</span>
          <span className="hidden group-data-open/disclosure:inline">Hide</span>
        </span>
        <ChevronDownIcon
          aria-hidden
          data-print="hide"
          className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 group-data-open/disclosure:rotate-180 motion-reduce:transition-none"
        />
      </CollapsibleTrigger>
      <CollapsibleContent
        hiddenUntilFound={!lazy}
        className="h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-200 ease-out data-ending-style:h-0 data-starting-style:h-0 motion-reduce:transition-none"
      >
        <div className="grid gap-4 px-3 pt-1 pb-4 sm:px-5 sm:pb-5">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  )
}
