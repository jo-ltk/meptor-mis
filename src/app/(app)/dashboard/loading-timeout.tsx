"use client"

import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"

/** After this long the skeleton is no longer "loading", it is stuck (slow database / saturated pooler). */
export const LOADING_TIMEOUT_MS = 12_000

/**
 * Escape hatch for the dashboard loading skeleton: if the server component behind it has not streamed in
 * after LOADING_TIMEOUT_MS, say so and offer a reload instead of leaving an infinite skeleton on screen.
 * Renders nothing while loading is still within a normal budget.
 */
export function LoadingTimeoutNotice() {
  const [stuck, setStuck] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setStuck(true), LOADING_TIMEOUT_MS)
    return () => clearTimeout(timer)
  }, [])
  if (!stuck) return null
  return (
    <div
      role="alert"
      className="mx-auto flex w-full max-w-[1440px] flex-wrap items-center justify-center gap-3 px-4 pt-4 text-center md:px-6 lg:px-3"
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
