import * as React from "react"

const MOBILE_BREAKPOINT = 768

// Same behaviour as the shadcn default hook, written with useSyncExternalStore (no setState in an effect).
// `breakpoint` lets the sidebar switch to a Sheet below 1024px while other callers keep 768px.
export function useIsMobile(breakpoint: number = MOBILE_BREAKPOINT) {
  const query = `(max-width: ${breakpoint - 1}px)`
  const subscribe = React.useCallback(
    (onChange: () => void) => {
      const mql = window.matchMedia(query)
      mql.addEventListener("change", onChange)
      return () => mql.removeEventListener("change", onChange)
    },
    [query],
  )
  return React.useSyncExternalStore(
    subscribe,
    // Not window.innerWidth: reading that makes the browser lay the page out at once, on every render.
    () => window.matchMedia(query).matches,
    () => false,
  )
}
