"use client"

import * as React from "react"

/**
 * Where popups (menus) should render. null = the page body. The phone sidebar drawer lives in the browser's top layer, which paints above
 * everything outside it, so menus opened from inside the drawer must render inside the drawer too (otherwise they open underneath it).
 */
export const PortalContainerContext = React.createContext<HTMLElement | null>(null)

export function usePortalContainer() {
  return React.useContext(PortalContainerContext)
}
