"use client"

import { useState, type CSSProperties, type ReactNode } from "react"
import { Drawer, DrawerBackdrop, DrawerContent, DrawerDescription, DrawerTitle } from "@ui-sdk/react/drawer"
import { PortalContainerContext } from "@/components/ui/portal-container"

/** The sidebar on phones: slides in from the edge, swipe or tap outside to close. Loaded on narrow screens only. */
export default function SidebarDrawer({
  open,
  onOpenChange,
  side,
  dir,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  side: "left" | "right"
  dir?: string
  children: ReactNode
}) {
  // Menus opened from inside the phone drawer render inside it (the drawer is in the top layer; anything outside paints underneath).
  const [drawerEl, setDrawerEl] = useState<HTMLElement | null>(null)
  return (
    <Drawer open={open} onOpenChange={onOpenChange} side={side} preventEdgeSwipe>
      {/* While the drawer slides out its backdrop must not catch taps (the first tap after closing was swallowed). */}
      <DrawerBackdrop className="fixed inset-0 z-50 bg-foreground/40 supports-backdrop-filter:backdrop-blur-xs data-ending-style:pointer-events-none" />
      <DrawerContent
        ref={setDrawerEl}
        dir={dir}
        data-sidebar="sidebar"
        data-slot="sidebar"
        data-mobile="true"
        aria-label="Main menu"
        // Never wider than the phone (leaves a strip of the page to tap), as tall as the visible screen, clear of the notch / home bar.
        className="flex h-dvh w-[min(20rem,calc(100vw-2.5rem))] flex-col overflow-x-hidden overflow-y-auto overscroll-contain bg-sidebar pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] text-sidebar-foreground shadow-2xl outline-none"
        style={{ "--sidebar-width": "min(20rem, calc(100vw - 3rem))" } as CSSProperties}
      >
        <DrawerTitle className="sr-only">Main menu</DrawerTitle>
        <DrawerDescription className="sr-only">Pages of the workspace</DrawerDescription>
        <PortalContainerContext.Provider value={drawerEl}>
          {/* Short / landscape phones: the footer (organisation switcher + account) must not squeeze the page list to
              nothing. The list keeps a minimum height and the whole drawer scrolls as the fallback. */}
          <div className="flex min-h-0 w-full flex-1 flex-col [&_[data-slot=sidebar-content]]:min-h-40">{children}</div>
        </PortalContainerContext.Provider>
      </DrawerContent>
    </Drawer>
  )
}
