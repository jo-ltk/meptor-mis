"use client"

import { useState } from "react"
import { ChevronDownIcon, SearchIcon, SlidersHorizontalIcon, XIcon } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { onReach } from "@/components/ui/on-reach"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet"
import { cn } from "@/lib/utils"

/**
 * The row above every table: search · date range · facets · Reset (only when something is set) ·
 * spacer · view options. Under 768px only the search stays inline; facets move into a Sheet behind
 * an outline "Filters" button with a count badge. Page-level period filters belong in PageHero.
 */
export function FilterToolbar({
  search,
  children,
  activeCount = 0,
  onReset,
  view,
  action,
  className,
}: {
  search?: React.ReactNode
  /** Facets and the date range. */
  children?: React.ReactNode
  /** Number of active facet / date filters (drives Reset and the mobile badge). */
  activeCount?: number
  onReset?: () => void
  /** View options (column visibility). */
  view?: React.ReactNode
  /** One primary action, right-aligned. */
  action?: React.ReactNode
  className?: string
}) {
  const [open, setOpen] = useState(false)
  return (
    <div data-print="hide" className={cn("flex max-w-full min-w-0 flex-wrap items-center gap-2 md:gap-3", className)}>
      {search}
      {children && (
        <>
          <div className="hidden min-w-0 flex-wrap items-center gap-2 md:flex">{children}</div>
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger render={<Button variant="outline" size="sm" className="md:hidden" />}>
              <SlidersHorizontalIcon />
              Filters
              {activeCount > 0 && (
                <Badge variant="neutral" className="ml-0.5 h-5 min-w-5 px-1.5">
                  {activeCount}
                </Badge>
              )}
            </SheetTrigger>
            {/* Sized to its filters (up to 85% of the screen, then it scrolls): no tall empty sheet on phones. */}
            <SheetContent className="max-h-[85dvh] gap-2 overflow-y-auto rounded-t-2xl pb-[env(safe-area-inset-bottom)]">
              <SheetHeader>
                <SheetTitle>Filters</SheetTitle>
                <SheetDescription>Narrow the rows shown in this table.</SheetDescription>
              </SheetHeader>
              <div className="flex flex-col gap-3 px-4 pb-6 *:w-full *:justify-between">
                {children}
                {activeCount > 0 && onReset && (
                  <Button variant="ghost" onClick={onReset}>
                    Reset filters
                  </Button>
                )}
              </div>
            </SheetContent>
          </Sheet>
        </>
      )}
      {activeCount > 0 && onReset && (
        <Button variant="ghost" size="sm" onClick={onReset} className="hidden md:inline-flex">
          Reset
          <XIcon />
        </Button>
      )}
      {/* Phones: view options and the action wrap onto their own line instead of running off the screen. */}
      <div className="ml-auto flex max-w-full min-w-0 flex-wrap items-center justify-end gap-2">
        {view}
        {action}
      </div>
    </div>
  )
}

/** Pill search field (36px, input border on card). */
export function ToolbarSearch({
  value,
  onChange,
  placeholder = "Search…",
  label = "Search table",
  className,
}: {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  label?: string
  className?: string
}) {
  return (
    <InputGroup className={cn("w-full rounded-full sm:w-72", className)}>
      <InputGroupAddon className="pl-3">
        <SearchIcon />
      </InputGroupAddon>
      <InputGroupInput
        type="search"
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={label}
      />
      {value && (
        <InputGroupAddon align="inline-end" className="pr-1.5">
          <Button variant="ghost" size="icon-xs" aria-label="Clear search" onClick={() => onChange("")}>
            <XIcon />
          </Button>
        </InputGroupAddon>
      )}
    </InputGroup>
  )
}

export type FacetOption = { value: string; label: string; count?: number }

export type Facet = { title: string; options: FacetOption[]; selected: string[]; onChange: (values: string[]) => void }
const Facet = onReach<Facet>(() => import("./facet-popup").then((m) => m.default))

/** Faceted filter: Popover + Command with checkboxes. Trigger reads "Source: All" / "Source: Google" / "Stage: 2 selected". */
export function FacetFilter({ title, options, selected, onChange, className }: Facet & { className?: string }) {
  const summary =
    selected.length === 0
      ? "All"
      : selected.length === 1
        ? (options.find((o) => o.value === selected[0])?.label ?? selected[0])
        : `${selected.length} selected`
  return (
    <Facet
      {...{ title, options, selected, onChange }}
      trigger={{
        "aria-haspopup": "dialog",
        className: cn(buttonVariants({ variant: "outline" }), "max-w-full font-normal", className),
        children: (
          <>
            <span className="truncate">
              <span className="font-medium">{title}:</span> {summary}
            </span>
            <ChevronDownIcon className="text-muted-foreground" />
          </>
        ),
      }}
    />
  )
}
