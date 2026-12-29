"use client"

/**
 * The tabs, headings, lists and pagers are server-rendered; completing a follow-up used to change only its own row and left every count
 * as it was until the refreshed page landed. These pieces read the completions made on this screen, so all of them change together.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { BdCursorPager } from "@/components/business-development/shared"
import {
  countsAfter,
  pendingCompletions,
  type CompletedFollowUp,
  type FollowUpBucket,
  type FollowUpCounts,
  type FollowUpKind,
} from "@/lib/follow-up-figures"
import { formatInt } from "@/lib/format"
import { useRefreshUntilConfirmed } from "@/lib/use-refresh-until-confirmed"

type Ctx = {
  counts: FollowUpCounts
  gone: ReadonlySet<string>
  complete: (done: CompletedFollowUp) => void
  /** The save was refused: the follow-up is listed again. */
  restore: (key: string) => void
}
const NONE: FollowUpCounts = { overdue: { leads: 0, bd: 0 }, today: { leads: 0, bd: 0 }, week: { leads: 0, bd: 0 } }
const FollowUpsContext = createContext<Ctx>({ counts: NONE, gone: new Set(), complete: () => {}, restore: () => {} })

/** After this long the server's version is shown even if it still lists the follow-up. */
const KEEP_MS = 45_000

export function FollowUpsLive({
  counts,
  serverKeys,
  today,
  days,
  children,
}: {
  counts: FollowUpCounts
  /** Every follow-up listed in this payload. */
  serverKeys: string[]
  today: string
  days: number
  children: React.ReactNode
}) {
  const router = useRouter()
  const [done, setDone] = useState<readonly CompletedFollowUp[]>([])
  const [seen, setSeen] = useState(serverKeys)
  if (seen !== serverKeys) {
    setSeen(serverKeys)
    const kept = pendingCompletions(done, serverKeys)
    if (kept.length !== done.length) setDone(kept)
  }
  useRefreshUntilConfirmed(router, done.length > 0)
  useEffect(() => {
    if (!done.length) return
    const timer = setTimeout(() => setDone([]), KEEP_MS)
    return () => clearTimeout(timer)
  }, [done])
  const complete = useCallback((d: CompletedFollowUp) => setDone((list) => [...list.filter((x) => x.key !== d.key), d]), [])
  const restore = useCallback((key: string) => setDone((list) => list.filter((x) => x.key !== key)), [])
  const value = useMemo<Ctx>(() => {
    const pending = pendingCompletions(done, serverKeys)
    return { counts: countsAfter(counts, pending, today, days), gone: new Set(pending.map((d) => d.key)), complete, restore }
  }, [done, serverKeys, counts, today, days, complete, restore])
  return <FollowUpsContext.Provider value={value}>{children}</FollowUpsContext.Provider>
}

export const useFollowUpCompleted = () => useContext(FollowUpsContext).complete
export const useFollowUpRestore = () => useContext(FollowUpsContext).restore

/** How many are left in one or more sections, `plus` what is counted beside them (invoices to collect). */
export function FollowUpCount({ of, kind, plus = 0 }: { of: FollowUpBucket | FollowUpBucket[]; kind?: FollowUpKind; plus?: number }) {
  const { counts } = useContext(FollowUpsContext)
  return <>{formatInt([of].flat().reduce((n, x) => n + (kind ? counts[x][kind] : counts[x].leads + counts[x].bd), plus))}</>
}

/** Shows its content until every follow-up it stands for is completed (one row, or a date heading over several), then `fallback`. */
export function FollowUpGate({
  keys,
  fallback = null,
  children,
}: {
  keys: string[]
  fallback?: React.ReactNode
  children: React.ReactNode
}) {
  const { gone } = useContext(FollowUpsContext)
  return <>{keys.length > 0 && keys.every((k) => gone.has(k)) ? fallback : children}</>
}

/** "2 to do" beside a date. */
export function FollowUpsLeft({ keys }: { keys: string[] }) {
  const { gone } = useContext(FollowUpsContext)
  return <>{formatInt(keys.filter((k) => !gone.has(k)).length)} to do</>
}

/** Section content while the section still has follow-ups on any page, else its empty message. */
export function FollowUpSection({ of, empty, children }: { of: FollowUpBucket; empty: React.ReactNode; children: React.ReactNode }) {
  const c = useContext(FollowUpsContext).counts[of]
  return <>{c.leads + c.bd > 0 ? children : empty}</>
}

export function FollowUpPager({
  keys,
  total,
  shown,
  ...rest
}: React.ComponentProps<typeof BdCursorPager> & { keys: string[]; total: number }) {
  const { gone } = useContext(FollowUpsContext)
  const n = keys.filter((k) => gone.has(k)).length
  return <BdCursorPager {...rest} total={Math.max(0, total - n)} shown={Math.max(0, shown - n)} />
}
