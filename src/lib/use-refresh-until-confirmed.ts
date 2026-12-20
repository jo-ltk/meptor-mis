"use client"

import { useEffect, useRef } from "react"
import type { useRouter } from "next/navigation"

/**
 * A mutation's optimistic UI is only confirmed when refreshed server data matches it. The refresh
 * that follows a save can be slow on the single pooled connection, or land with the pre-mutation
 * payload, which left stale lists/counts/totals on screen until a manual reload (TEST17). While
 * `unconfirmed`, re-refresh every 3 s for up to `maxMs`; callers keep their optimistic state
 * until fresh data confirms it (never clear it just because a new payload arrived).
 */
export function useRefreshUntilConfirmed(
  router: ReturnType<typeof useRouter>,
  unconfirmed: boolean,
  maxMs = 30_000,
) {
  const startedAt = useRef<number | null>(null)
  useEffect(() => {
    if (!unconfirmed) {
      startedAt.current = null
      return
    }
    startedAt.current ??= Date.now()
    const timer = setInterval(() => {
      if (startedAt.current && Date.now() - startedAt.current > maxMs) {
        clearInterval(timer)
        return
      }
      router.refresh()
    }, 3_000)
    return () => clearInterval(timer)
  }, [router, unconfirmed, maxMs])
}

/** Optimistic hides confirmed by fresh data: keep only ids the fresh rows still contain. */
export function unconfirmedHides(hidden: ReadonlySet<string>, data: readonly { id: string }[]) {
  if (!hidden.size) return hidden
  const present = new Set(data.map((r) => r.id))
  const keep = [...hidden].filter((id) => present.has(id))
  return keep.length === hidden.size ? hidden : new Set(keep)
}
