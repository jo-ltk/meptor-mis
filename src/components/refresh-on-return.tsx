"use client"

import { useEffect, useRef } from "react"
import { useRouter } from "next/navigation"

const STALE_AFTER_MS = 30_000
/**
 * The last browser Back/Forward, and what to run on the page now on screen. Next usually shows the page being returned
 * to before this listener is called, but not always, so both orders are handled: the page on screen is told about the
 * event, and a page that appears just after it looks at `lastPop`.
 */
let lastPop = -Infinity
const onScreen = new Set<() => void>()
if (typeof window !== "undefined") {
  window.addEventListener("popstate", () => {
    lastPop = performance.now()
    setTimeout(() => onScreen.forEach((returned) => returned()), 0)
  })
}

/**
 * Keeps report figures current without a manual reload. Back/Forward shows the page exactly as it was left, and an open
 * tab never hears about a colleague's work, so the KPIs could say 3 while the list already had 4. Re-reads the page's
 * server data after Back/Forward, and when the tab is looked at again after `STALE_AFTER_MS`. Refreshing keeps scroll
 * position, open popups and typed text.
 */
export function RefreshOnReturn() {
  const router = useRouter()
  const readAt = useRef(-Infinity)
  useEffect(() => {
    const refresh = () => {
      readAt.current = performance.now()
      router.refresh()
    }
    const returned = () => {
      if (performance.now() - lastPop < 3_000 && readAt.current < lastPop) refresh()
    }
    // Opened by a link: the data has just been read. Refreshes only if a Back/Forward is, or turns out to be, the reason.
    returned()
    readAt.current = performance.now()
    const onLook = () => {
      if (document.visibilityState === "visible" && performance.now() - readAt.current > STALE_AFTER_MS) refresh()
    }
    onScreen.add(returned)
    document.addEventListener("visibilitychange", onLook)
    window.addEventListener("focus", onLook)
    return () => {
      onScreen.delete(returned)
      document.removeEventListener("visibilitychange", onLook)
      window.removeEventListener("focus", onLook)
    }
  }, [router])
  return null
}
