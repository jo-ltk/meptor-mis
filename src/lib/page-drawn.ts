"use client"

import { useCallback, useEffect } from "react"
import { useRouter } from "next/navigation"

/**
 * How long the answer of a save may take to draw the page before it is asked for again. A refresh started sooner REPLACES that answer:
 * Next drops the page that is already on its way and starts over, so on a slow connection a refresh "to be sure" right after a save,
 * and another one 2-3 s later, kept the old figures on screen until a manual reload.
 */
export const REDRAW_GRACE_MS = 8_000
const TRIES = 2

let drawnAt = -Infinity

/** Notes every time the server's version of a page is put on screen: only a new server answer brings new `children`. */
export function PageDrawn({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    drawnAt = performance.now()
  }, [children])
  return children
}

/** Refreshes only while nothing newer than `savedAt` has been drawn and the same page is still open. */
export function refreshUnlessDrawn(refresh: () => void, savedAt: number, tries = TRIES) {
  const here = window.location.pathname
  const check = (left: number) =>
    setTimeout(() => {
      if (window.location.pathname !== here || drawnAt >= savedAt) return
      refresh()
      if (left > 1) check(left - 1)
    }, REDRAW_GRACE_MS)
  check(tries)
}

/**
 * Call after a server action that revalidates (every save in the app does): its own answer carries this page freshly drawn, so there is
 * nothing to load again. NEVER call router.refresh() after such an action. After a fetch() to a route handler, which sends no page back,
 * router.refresh() is right.
 */
export function useRedrawAfterSave() {
  const router = useRouter()
  return useCallback(() => refreshUnlessDrawn(() => router.refresh(), performance.now() - 250), [router])
}
