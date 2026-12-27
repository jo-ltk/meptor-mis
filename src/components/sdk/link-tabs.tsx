"use client"

import { useRouter } from "next/navigation"
import { Tabs, TabsList, TabsTab } from "@ui-sdk/react/tabs"
import { HoverLink } from "@/components/hover-link"
import { OtherTabs } from "@/components/records/action-menu"
import { GlidePill } from "@/components/sdk/glide-pill"
import { TAB, TAB_LIST } from "@/components/sdk/styles"
import { foldTabsByWidth } from "@/lib/fold-tabs"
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
  const { shown, menus } = foldTabsByWidth(items, (x) => x.value === value)
  return (
    <Tabs
      value={value}
      onValueChange={(next) => {
        const item = items.find((i) => i.value === next)
        if (item && item.value !== value) router.push(item.href, { scroll: false })
      }}
      className={cn("flex min-w-0 items-center gap-1", className)}
    >
      <TabsList
        aria-label={label}
        // Phones: always one row. It scrolls in its own track, and GlidePill brings the open tab into view.
        className={cn(TAB_LIST, "min-w-0")}
      >
        <GlidePill />
        {shown.map(({ tab: item, className }) => (
          <TabsTab
            key={item.value}
            value={item.value}
            render={<HoverLink href={item.href} scroll={false} />}
            className={cn(TAB, "cursor-pointer", className)}
          >
            {item.label}
          </TabsTab>
        ))}
      </TabsList>
      {menus.map((m) => (
        <OtherTabs key={m.className} tabs={m.rest} className={m.className} />
      ))}
    </Tabs>
  )
}
