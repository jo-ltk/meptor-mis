"use client"

import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"

/** After this long the skeleton is no longer "loading", it is stuck (slow database / saturated pooler). */
export const LOADING_TIMEOUT_MS = 8_000

/**
 * One wait can show several skeletons in a row (the dashboard's loading.tsx, then the page's own fallback). The clock starts
 * with the first of them, so the notice comes after LOADING_TIMEOUT_MS of waiting, not of the last skeleton.
 */
const HANDOVER_MS = 1_000
let waitingSince = 0
let lastGone = -Infinity
export function skeletonShown(now: number): number {
  if (now - lastGone > HANDOVER_MS) waitingSince = now
  lastGone = Infinity
  return Math.max(0, LOADING_TIMEOUT_MS - (now - waitingSince))
}
export function skeletonGone(now: number) {
  lastGone = now
}

/**
 * Escape hatch for every page skeleton (PageSkeleton renders it): if the server component behind it has not streamed in
 * after LOADING_TIMEOUT_MS, say so and offer a reload instead of leaving an infinite skeleton on screen.
 * Renders nothing while loading is still within a normal budget.
 */
export function LoadingTimeoutNotice() {
  const [stuck, setStuck] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setStuck(true), skeletonShown(Date.now()))
    return () => {
      clearTimeout(timer)
      skeletonGone(Date.now())
    }
  }, [])
  if (!stuck) return null
  return (
    <div
      role="alert"
      className="mx-auto flex w-full max-w-[1440px] flex-wrap items-center justify-center gap-3 px-4 pt-4 text-center md:px-5"
    >
      <p className="text-sm text-muted-foreground">
        This is taking longer than usual — the server may be busy. Wait a moment, or reload the page.
      </p>
      <Button size="sm" variant="outline" onClick={() => window.location.reload()}>
        Reload page
      </Button>
    </div>
  )
}
