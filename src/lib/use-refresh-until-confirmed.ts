"use client"

import { useEffect, useRef, useTransition } from "react"
import type { useRouter } from "next/navigation"
import { REDRAW_GRACE_MS } from "@/lib/page-drawn"

/**
 * A mutation's optimistic UI is only confirmed when refreshed server data matches it. The refresh
 * that follows a save can be slow on the single pooled connection (TEST17). While `unconfirmed`, the
 * save's own answer first gets REDRAW_GRACE_MS to arrive (a refresh would replace it, see page-drawn.ts);
 * after that the page is asked for again every 3 s for up to `maxMs`. Callers keep their optimistic state
 * until fresh data confirms it (never clear it just because a new payload arrived).
 *
 * The next refresh waits until the previous one has finished. A new refresh replaces one still in flight, so on a
 * connection where the page takes longer than 3 s, refreshing on a fixed timer meant that none of them ever landed and
 * the totals stayed old for the whole period.
 */
export function useRefreshUntilConfirmed(
  router: ReturnType<typeof useRouter>,
  unconfirmed: boolean,
  maxMs = 30_000,
) {
  const startedAt = useRef<number | null>(null)
  const asked = useRef(false)
  const [refreshing, startRefresh] = useTransition()
  useEffect(() => {
    if (!unconfirmed) {
      startedAt.current = null
      asked.current = false
      return
    }
    startedAt.current ??= Date.now()
    if (refreshing || Date.now() - startedAt.current > maxMs) return
    const timer = setTimeout(
      () => {
        asked.current = true
        startRefresh(() => router.refresh())
      },
      asked.current ? 3_000 : REDRAW_GRACE_MS,
    )
    return () => clearTimeout(timer)
  }, [router, unconfirmed, maxMs, refreshing])
}

/** Optimistic hides confirmed by fresh data: keep only ids the fresh rows still contain. */
export function unconfirmedHides(hidden: ReadonlySet<string>, data: readonly { id: string }[]) {
  if (!hidden.size) return hidden
  const present = new Set(data.map((r) => r.id))
  const keep = [...hidden].filter((id) => present.has(id))
  return keep.length === hidden.size ? hidden : new Set(keep)
}
