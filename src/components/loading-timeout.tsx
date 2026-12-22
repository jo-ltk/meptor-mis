"use client"

import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"

/** After this long a loading placeholder is no longer "loading", it is stuck (slow database, lost connection). */
export const LOADING_TIMEOUT_MS = 8_000

/**
 * One wait can show several placeholders in a row (the dashboard's loading.tsx, then the page's own fallback). A gap shorter than this
 * between them is still the same wait.
 */
export const HANDOVER_MS = 1_000

/** Told every so often whether a placeholder is on screen; answers whether the wait has become too long. Pure, unit-tested. */
export function createLoadingClock() {
  let since: number | null = null
  let lastSeen = 0
  return (loading: boolean, now: number): boolean => {
    if (loading) {
      if (since === null || now - lastSeen > HANDOVER_MS) since = now
      lastSeen = now
      return now - since >= LOADING_TIMEOUT_MS
    }
    if (since !== null && now - lastSeen > HANDOVER_MS) since = null
    return false
  }
}

/** Put on the outermost element of every page-level placeholder; LoadingWatch looks for it. */
export const PAGE_LOADING = { "data-page-loading": "" } as const

/** Any placeholder counts, also one inside a page (a chart, the sidebar), except where a dialog or the assistant has its own retry. */
const PLACEHOLDER = '[data-page-loading], [data-slot="skeleton"]'
const OWN_RETRY = '[role="dialog"], [data-own-retry]'

/** On screen, not in a page that Next keeps mounted but hidden. */
export function pageIsLoading(root: ParentNode = document): boolean {
  return [...root.querySelectorAll<HTMLElement>(PLACEHOLDER)].some(
    (el) => !el.closest(OWN_RETRY) && (typeof el.checkVisibility === "function" ? el.checkVisibility() : el.offsetParent !== null),
  )
}

/**
 * The way out of an endless skeleton, mounted once in the dashboard layout. The notice used to live inside the skeleton itself, where it
 * never ran after a full page load: React does not hydrate a server-rendered Suspense fallback while its content is still pending, so
 * no effect, no timer and no button. The layout is hydrated at once and only has to look whether a placeholder is on screen.
 */
export function LoadingWatch() {
  const [stuck, setStuck] = useState(false)
  useEffect(() => {
    const clock = createLoadingClock()
    const timer = setInterval(() => setStuck(clock(pageIsLoading(), Date.now())), 500)
    return () => clearInterval(timer)
  }, [])
  return stuck ? <FloatingSlowNotice onRetry={() => window.location.reload()} /> : null
}

/** Over the page, below the top bar: for a wait that has no place of its own on the screen. */
export function FloatingSlowNotice({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="pointer-events-none fixed inset-x-0 top-18 z-[60] flex justify-center px-4 print:hidden">
      <SlowNotice
        className="pointer-events-auto rounded-xl border border-border bg-card px-4 py-3 shadow-pop"
        onRetry={onRetry}
      />
    </div>
  )
}

function SlowNotice({ onRetry, className = "" }: { onRetry: () => void; className?: string }) {
  return (
    <div role="alert" className={`flex flex-wrap items-center justify-center gap-3 text-center ${className}`}>
      <p className="text-sm text-muted-foreground">This is taking longer than usual. The server may be busy.</p>
      <Button size="sm" variant="outline" onClick={onRetry}>
        Retry
      </Button>
    </div>
  )
}

/** For a placeholder drawn by the browser itself (a dialog or panel that is reading its data): offers `onRetry` once the wait is too long. */
export function LoadingTimeoutNotice({ onRetry, className = "" }: { onRetry: () => void; className?: string }) {
  const [stuck, setStuck] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setStuck(true), LOADING_TIMEOUT_MS)
    return () => clearTimeout(timer)
  }, [])
  return stuck ? <SlowNotice onRetry={onRetry} className={className} /> : null
}
