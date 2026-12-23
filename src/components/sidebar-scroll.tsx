"use client"

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { ChevronDownIcon, ChevronUpIcon } from "lucide-react"
import { SidebarContent } from "@/components/ui/sidebar"
import { cn } from "@/lib/utils"
import { wholeRowsHeight } from "@/lib/whole-rows"

/** Height of the "More pages" row in px (h-7). */
const MORE_ROW = 28

/**
 * The sidebar's page list. An administrator has more pages than a 1080p screen has room for, and the list used to stop in the middle of a
 * link directly above the organisation switcher, which read as the switcher covering that link. When the pages do not fit, the list now
 * ends below a whole link and a row of its own says that there are more; the organisation switcher always starts below that row.
 */
export function SidebarScroll({ children }: { children: ReactNode }) {
  const frame = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const inner = useRef<HTMLDivElement>(null)
  /** Height of the list while the pages do not fit; null when they do (or before the first measure: a plain scrolling list). */
  const [height, setHeight] = useState<number | null>(null)
  const [atEnd, setAtEnd] = useState(false)

  useLayoutEffect(() => {
    const box = frame.current
    const pages = inner.current
    if (!box || !pages) return
    const measure = () => {
      const room = box.clientHeight
      if (!room) return // hidden (another breakpoint)
      if (pages.offsetHeight <= room) return setHeight(null)
      const top = pages.getBoundingClientRect().top
      const rows = [...pages.querySelectorAll('[data-slot="sidebar-menu-item"]')].map((el) => el.getBoundingClientRect().bottom - top)
      setHeight(Math.floor(wholeRowsHeight(rows, room - MORE_ROW)))
    }
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(box)
    watch.observe(pages)
    return () => watch.disconnect()
  }, [])

  // The active page must not sit hidden below the "More pages" row: bring it into view on
  // arrival (and after the whole-rows height is measured), without scrolling the page itself.
  useEffect(() => {
    const el = list.current
    const pages = inner.current
    if (!el || !pages) return
    // No usePathname here: the shell renders without Suspense, and a client hook that needs the
    // route made prerendering dynamic. Watch aria-current move instead.
    const reveal = () => {
      const active = pages.querySelector('[aria-current="page"]')
      if (!active) return
      requestAnimationFrame(() => {
        const box = el.getBoundingClientRect()
        const row = active.getBoundingClientRect()
        if (row.top < box.top) el.scrollTop -= box.top - row.top + 8
        else if (row.bottom > box.bottom) el.scrollTop += row.bottom - box.bottom + 8
      })
    }
    reveal()
    const watch = new MutationObserver(reveal)
    watch.observe(pages, { subtree: true, attributes: true, attributeFilter: ["aria-current"] })
    return () => watch.disconnect()
  }, [height])

  const onScroll = () => {
    const el = list.current
    if (el) setAtEnd(el.scrollHeight - el.scrollTop - el.clientHeight <= 8)
  }
  const Icon = atEnd ? ChevronUpIcon : ChevronDownIcon
  const label = atEnd ? "Back to the first pages" : "More pages"
  return (
    <div ref={frame} data-slot="sidebar-scroll" className="flex min-h-0 flex-1 flex-col max-lg:min-h-48">
      <SidebarContent ref={list} onScroll={onScroll} className={cn(height !== null && "flex-none")} style={height === null ? undefined : { height }}>
        <div ref={inner} className="flex shrink-0 flex-col">
          {children}
        </div>
      </SidebarContent>
      {height !== null && (
        <button
          type="button"
          // The links themselves are all reachable with Tab; this row is for the mouse.
          tabIndex={-1}
          title={label}
          onClick={() => {
            const el = list.current
            if (el) el.scrollTo({ top: atEnd ? 0 : el.scrollTop + el.clientHeight * 0.8, behavior: "smooth" })
          }}
          className="flex min-h-7 flex-1 cursor-pointer items-center justify-center gap-1.5 text-caption text-muted-foreground outline-none hover:text-foreground"
        >
          <Icon aria-hidden className="size-3.5 shrink-0" />
          <span className="group-data-[collapsible=icon]:sr-only">{label}</span>
        </button>
      )}
    </div>
  )
}
