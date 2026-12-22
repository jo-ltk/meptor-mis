"use client"

import { useCallback, useState } from "react"
import type { useRouter } from "next/navigation"
import { useRefreshUntilConfirmed } from "./use-refresh-until-confirmed"

/** How long a saved value may stand in for the server's own. */
const KEEP_MS = 45_000

/** Changes the server's rows do not show yet. */
export function unconfirmedChanges<C>(changes: ReadonlyMap<string, C>, confirmed: (id: string, change: C) => boolean) {
  return new Map([...changes].filter(([id, change]) => !confirmed(id, change)))
}

/**
 * Values just saved, shown until the refreshed page holds them. `confirmed` compares one change with the rows of the current
 * payload; while any is left the page keeps refreshing, and after KEEP_MS the server's row is the truth again.
 */
export function useConfirmedChanges<C>(router: ReturnType<typeof useRouter>, confirmed: (id: string, change: C) => boolean) {
  const [changes, setChanges] = useState<ReadonlyMap<string, C>>(new Map())
  const pending = unconfirmedChanges(changes, confirmed)
  if (pending.size !== changes.size) setChanges(pending)
  useRefreshUntilConfirmed(router, pending.size > 0, KEEP_MS)
  const publish = useCallback((id: string, change: C) => {
    setChanges((m) => new Map(m).set(id, change))
    setTimeout(() => setChanges((m) => (m.get(id) === change ? new Map([...m].filter(([key]) => key !== id)) : m)), KEEP_MS)
  }, [])
  return { pending: pending as ReadonlyMap<string, C>, publish }
}
