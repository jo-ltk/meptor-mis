"use client"

import { useLayoutEffect, useState } from "react"

/**
 * The open state of a dropdown, menu or popover. Next only hides a page or popup that is left, it does not take it down: a list that was
 * still open came back on top of the page on return. Every in-page list therefore gets its open state from here and forgets it when hidden.
 */
export function useOpen<Rest extends unknown[]>(onOpenChange?: (open: boolean, ...rest: Rest) => void, startOpen = false) {
  const [open, setOpen] = useState(startOpen)
  useLayoutEffect(() => () => setOpen(false), [])
  return {
    open,
    onOpenChange: (next: boolean, ...rest: Rest) => {
      setOpen(next)
      onOpenChange?.(next, ...rest)
    },
  }
}
