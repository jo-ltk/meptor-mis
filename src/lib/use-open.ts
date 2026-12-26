"use client"

import { useEffect, useLayoutEffect, useRef, useState } from "react"

/**
 * The open state of a dropdown, menu or popover. Next only hides a page or popup that is left, it does not take it down: a list that was
 * still open came back on top of the page on return. Every in-page list therefore gets its open state from here and forgets it when hidden.
 * `startOpen`: the press that loaded the list also opens it. It opens just after it is set up, because a list that is open from the start
 * does not take the focus.
 */
export function useOpen<Rest extends unknown[]>(onOpenChange?: (open: boolean, ...rest: Rest) => void, startOpen = false) {
  const [open, setOpen] = useState(false)
  const waiting = useRef(startOpen)
  useLayoutEffect(() => {
    if (waiting.current) setOpen(true)
    return () => setOpen(false)
  }, [])
  useEffect(() => {
    if (open) waiting.current = false
  }, [open])
  return {
    open,
    onOpenChange: (next: boolean, ...rest: Rest) => {
      setOpen(next)
      onOpenChange?.(next, ...rest)
    },
  }
}
