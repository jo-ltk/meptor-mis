"use client"

import * as React from "react"
import { ChevronRightIcon } from "lucide-react"
import { cn } from "@/lib/utils"

/**
 * Table in its own horizontal scroll box (the page itself never scrolls sideways).
 * When columns overflow and more are hidden to the right, a fade + "Scroll" pill hint at it;
 * both disappear at the end of the scroll (and never show when everything fits).
 * `stack`: on phones every row is a card instead, the first cell on top and the others under their column name.
 */
const STACK = cn(
  "max-sm:block max-sm:[&_tbody]:block max-sm:[&_thead]:hidden",
  "max-sm:[&_tr]:grid max-sm:[&_tr]:grid-cols-2 max-sm:[&_tr]:gap-x-3 max-sm:[&_tr]:gap-y-2 max-sm:[&_tr]:py-3",
  "max-sm:[&_th]:col-span-full max-sm:[&_th]:p-0",
  "max-sm:[&_td]:block max-sm:[&_td]:h-auto max-sm:[&_td]:min-w-0 max-sm:[&_td]:p-0 max-sm:[&_td]:text-start max-sm:[&_td]:whitespace-normal max-sm:[&_td]:[overflow-wrap:anywhere]",
  "max-sm:[&_td:first-child]:col-span-full max-sm:[&_td:first-child]:text-base max-sm:[&_td:empty]:hidden",
  "max-sm:[&_[data-slot=badge]]:h-auto max-sm:[&_[data-slot=badge]]:max-w-full max-sm:[&_[data-slot=badge]]:whitespace-normal",
  "max-sm:[&_td:not(:first-child)]:before:block max-sm:[&_td:not(:first-child)]:before:text-caption max-sm:[&_td:not(:first-child)]:before:font-normal max-sm:[&_td:not(:first-child)]:before:text-muted-foreground max-sm:[&_td:not(:first-child)]:before:content-[attr(data-label)]",
)

function Table({ className, stack = false, ...props }: React.ComponentProps<"table"> & { stack?: boolean }) {
  const ref = React.useRef<HTMLDivElement>(null)
  const [moreRight, setMoreRight] = React.useState(false)
  React.useEffect(() => {
    const el = ref.current
    if (!el) return
    const update = () => setMoreRight(getComputedStyle(el).overflowX !== "visible" && el.scrollWidth - el.clientWidth - el.scrollLeft > 8)
    el.addEventListener("scroll", update, { passive: true })
    // Also calls update once at the start, when the page is laid out anyway.
    const ro = new ResizeObserver(update)
    ro.observe(el)
    if (el.firstElementChild) ro.observe(el.firstElementChild)
    return () => {
      el.removeEventListener("scroll", update)
      ro.disconnect()
    }
  }, [])
  // Every render: the rows are server content and may have changed.
  React.useEffect(() => {
    if (!stack || !ref.current) return
    const heads = [...ref.current.querySelectorAll("thead th")].map((h) => h.textContent ?? "")
    for (const row of ref.current.querySelectorAll("tbody tr"))
      for (const [i, cell] of [...row.children].entries()) if (i) cell.setAttribute("data-label", heads[i] ?? "")
  })
  return (
    <div className="relative w-full max-w-full min-w-0">
      <div
        ref={ref}
        data-slot="table-container"
        tabIndex={moreRight ? 0 : -1}
        role={moreRight ? "region" : undefined}
        aria-label={moreRight ? "Table, scroll sideways for more columns" : undefined}
        className="relative w-full max-w-full min-w-0 overflow-x-auto overscroll-x-contain outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <table data-slot="table" className={cn("w-full caption-bottom text-sm", stack && STACK, className)} {...props} />
      </div>
      {moreRight && (
        <>
          <span
            aria-hidden
            data-print="hide"
            className="pointer-events-none absolute inset-y-0 right-0 w-10 bg-linear-to-l from-card to-transparent"
          />
        </>
      )}
      {/* Below the table, not over it: on the last row it covered the edit buttons. */}
      {moreRight && (
        <div aria-hidden data-print="hide" className="pointer-events-none flex justify-end px-2 pt-1">
          <span className="inline-flex items-center gap-0.5 rounded-full border border-border bg-card/95 py-0.5 pr-1.5 pl-2 text-[11px] font-medium text-muted-foreground shadow-card">
            Scroll
            <ChevronRightIcon className="size-3" />
          </span>
        </div>
      )}
    </div>
  )
}

function TableHeader({ className, ...props }: React.ComponentProps<"thead">) {
  return (
    <thead
      data-slot="table-header"
      className={cn("[&_tr]:border-0 [&_tr]:bg-table-head [&_tr]:hover:bg-table-head", className)}
      {...props}
    />
  )
}

function TableBody({ className, ...props }: React.ComponentProps<"tbody">) {
  return <tbody data-slot="table-body" className={cn("[&_tr:last-child]:border-0", className)} {...props} />
}

function TableFooter({ className, ...props }: React.ComponentProps<"tfoot">) {
  return <tfoot data-slot="table-footer" className={cn("border-t bg-muted/60 font-medium [&>tr]:last:border-b-0", className)} {...props} />
}

function TableRow({ className, ...props }: React.ComponentProps<"tr">) {
  return (
    <tr
      data-slot="table-row"
      className={cn(
        "border-b border-row-border transition-colors duration-150 hover:bg-row-hover has-aria-expanded:bg-row-hover data-[state=selected]:bg-secondary",
        className,
      )}
      {...props}
    />
  )
}

function TableHead({ className, ...props }: React.ComponentProps<"th">) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        "h-10 px-3 text-left align-middle sm:px-4 text-xs font-medium tracking-[0.01em] whitespace-nowrap text-table-head-foreground first:rounded-l-md last:rounded-r-md [&:has([role=checkbox])]:pr-0",
        className,
      )}
      {...props}
    />
  )
}

function TableCell({ className, ...props }: React.ComponentProps<"td">) {
  return (
    <td
      data-slot="table-cell"
      className={cn("h-11 px-3 py-2.5 sm:px-4 align-middle whitespace-nowrap tabular-nums [&:has([role=checkbox])]:pr-0", className)}
      {...props}
    />
  )
}

function TableCaption({ className, ...props }: React.ComponentProps<"caption">) {
  return <caption data-slot="table-caption" className={cn("mt-4 text-sm text-muted-foreground", className)} {...props} />
}

export { Table, TableHeader, TableBody, TableFooter, TableHead, TableRow, TableCell, TableCaption }
