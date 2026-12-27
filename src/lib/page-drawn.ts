"use client"

import { useCallback, useEffect, useState, useSyncExternalStore } from "react"
import { useRouter } from "next/navigation"

/**
 * How long the answer of a save may take to draw the page before it is asked for again. A refresh started sooner REPLACES that answer:
 * Next drops the page that is already on its way and starts over, so on a slow connection a refresh "to be sure" right after a save,
 * and another one 2-3 s later, kept the old figures on screen until a manual reload.
 */
export const REDRAW_GRACE_MS = 8_000
const TRIES = 2
/** The longest a form waits for the page behind it: the first late retry has had its turn by then. */
export const REDRAW_WAIT_MS = REDRAW_GRACE_MS + 3_000

let drawnAt = -Infinity
let lastSave = -Infinity
const watchers = new Set<() => void>()
const watch = (tell: () => void) => {
  watchers.add(tell)
  return () => void watchers.delete(tell)
}

/** Whether the page on screen is at least as new as the last save. */
export const isPageDrawn = () => drawnAt >= lastSave

export function notePageDrawn() {
  drawnAt = performance.now()
  for (const tell of watchers) tell()
}

/** Notes every time the server's version of a page is put on screen: only a new server answer brings new `children`. */
export function PageDrawn({ children }: { children: React.ReactNode }) {
  useEffect(notePageDrawn, [children])
  return children
}

/** Refreshes only while nothing newer than `savedAt` has been drawn and the same page is still open. */
export function refreshUnlessDrawn(refresh: () => void, savedAt: number, tries = TRIES) {
  lastSave = savedAt
  const here = window.location.pathname
  const check = (left: number) =>
    setTimeout(() => {
      if (window.location.pathname !== here || drawnAt >= savedAt) return
      refresh()
      if (left > 1) check(left - 1)
    }, REDRAW_GRACE_MS)
  check(tries)
}

/** Done once the page on screen is at least as new as the last save, and after `most` ms in any case. */
export function pageDrawn(most: number) {
  return new Promise<void>((resolve) => {
    if (isPageDrawn()) return resolve()
    const done = () => {
      clearTimeout(timer)
      stop()
      resolve()
    }
    const stop = watch(() => isPageDrawn() && done())
    const timer = setTimeout(done, most)
  })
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

/**
 * False while the page on screen still shows the values from before the last save. A form opened from the page would start with them, and
 * saving it would undo that save or be refused as changed by someone else. Never goes back to false, so an open form stays, and gives up
 * after REDRAW_WAIT_MS, so the form always comes.
 */
export function usePageDrawn() {
  const drawn = useSyncExternalStore(watch, isPageDrawn, () => true)
  const [ready, setReady] = useState(drawn)
  if (drawn && !ready) setReady(true)
  useEffect(() => {
    if (ready) return
    const timer = setTimeout(() => setReady(true), REDRAW_WAIT_MS)
    return () => clearTimeout(timer)
  }, [ready])
  return ready
}
