import * as React from "react"

const MOBILE_BREAKPOINT = 768

// Same behaviour as the shadcn default hook, written with useSyncExternalStore (no setState in an effect).
// `breakpoint` lets the sidebar switch to a Sheet below 1024px while other callers keep 768px.
export function useIsMobile(breakpoint: number = MOBILE_BREAKPOINT) {
  const subscribe = React.useCallback(
    (onChange: () => void) => {
      const mql = window.matchMedia(`(max-width: ${breakpoint - 1}px)`)
      mql.addEventListener("change", onChange)
      return () => mql.removeEventListener("change", onChange)
    },
    [breakpoint],
  )
  return React.useSyncExternalStore(
    subscribe,
    () => window.innerWidth < breakpoint,
    () => false,
  )
}
