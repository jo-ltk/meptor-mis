"use client"

/**
 * The menu's "Follow-ups" number while a follow-up is being saved. The server's figure only comes back with the answer of the save,
 * which takes seconds on a slow connection, so the menu adds the change itself until a new figure arrives.
 */
import { useEffect, useSyncExternalStore } from "react"
import type { NavBadges } from "@/lib/nav"

const HREF = "/dashboard/follow-ups"
/** After the save has answered, how long its change is kept while the figure stays the same. */
const KEEP_MS = 8_000

/** \`base\` is the server's figure the change was made on. */
type Change = { delta: number; base: number }
let changes: readonly Change[] = []
let server = 0
let saving = 0
const watchers = new Set<() => void>()
const watch = (tell: () => void) => {
  watchers.add(tell)
  return () => void watchers.delete(tell)
}
const set = (next: readonly Change[]) => {
  changes = next
  for (const tell of watchers) tell()
}
const added = () => changes.reduce((n, c) => (c.base === server ? n + c.delta : n), 0)
const warn = (e: BeforeUnloadEvent) => e.preventDefault()

/** 1 when a follow-up moving from \`before\` to \`after\` becomes due, -1 when it stops being due. */
export const dueChange = (before: string | null, after: string | null, today: string) =>
  Number(!!after && after <= today) - Number(!!before && before <= today)

/**
 * Call when the save is sent; call the result with its answer. A save that failed is taken off the menu again. Until then, closing or
 * reloading the tab asks first: the screen already shows the follow-up as saved.
 */
export function followUpSaving(delta: number) {
  const change = { delta, base: server }
  if (!saving++) window.addEventListener("beforeunload", warn)
  if (delta) set([...changes, change])
  return (saved: boolean) => {
    if (!--saving) window.removeEventListener("beforeunload", warn)
    const drop = () => changes.includes(change) && set(changes.filter((c) => c !== change))
    if (saved) setTimeout(drop, KEEP_MS)
    else drop()
  }
}

/** The menu badges with the saves still on their way. */
export function useLiveBadges(badges: NavBadges): NavBadges {
  const known = badges[HREF]
  const count = known?.count ?? 0
  const delta = useSyncExternalStore(watch, added, () => 0)
  useEffect(() => {
    if (server === count) return
    server = count
    set(changes.filter((c) => c.base === count))
  }, [count])
  if (!delta) return badges
  return {
    ...badges,
    [HREF]: {
      label: known?.label ?? "follow-ups overdue or due today",
      count: Math.max(0, count + delta),
      calls: Math.max(0, (known?.calls ?? 0) + delta),
    },
  }
}
