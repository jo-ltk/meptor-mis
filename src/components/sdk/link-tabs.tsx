"use client"

import { useRouter } from "next/navigation"
import { Tabs, TabsList, TabsTab } from "@ui-sdk/react/tabs"
import { HoverLink } from "@/components/hover-link"
import { cn } from "@/lib/utils"

export type LinkTabItem = { value: string; label: React.ReactNode; href: string }

/**
 * Route- or query-driven tabs (ui-sdk Tabs, each tab rendered as a link). The server decides the selected `value` from
 * the URL; navigation re-renders the page, so no panels are mounted here. The controlled `value` alone
 * swallows the click (the primitive selects, the server value never changes, the anchor never navigates —
 * archived-records Business development tab), so onValueChange pushes the tab's href through the router,
 * per the ui-sdk Query String pattern. The anchor stays for modified clicks / open-in-new-tab.
 */
export function LinkTabs({ value, items, label, className }: { value: string; items: LinkTabItem[]; label: string; className?: string }) {
  const router = useRouter()
  return (
    <Tabs
      value={value}
      onValueChange={(next) => {
        const item = items.find((i) => i.value === next)
        if (item && item.value !== value) router.push(item.href, { scroll: false })
      }}
      className={cn("min-w-0", className)}
    >
      <TabsList
        aria-label={label}
        className="inline-flex max-w-full gap-1 overflow-x-auto overscroll-x-contain rounded-full border border-border bg-card p-1 shadow-card [scrollbar-width:none]"
      >
        {items.map((item) => (
          <TabsTab
            key={item.value}
            value={item.value}
            render={<HoverLink href={item.href} scroll={false} />}
            className="inline-flex h-9 shrink-0 cursor-pointer items-center justify-center rounded-full px-4 text-label whitespace-nowrap text-muted-foreground transition-colors outline-none select-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 aria-selected:bg-primary aria-selected:text-primary-foreground aria-selected:hover:bg-primary"
          >
            {item.label}
          </TabsTab>
        ))}
      </TabsList>
    </Tabs>
  )
}
