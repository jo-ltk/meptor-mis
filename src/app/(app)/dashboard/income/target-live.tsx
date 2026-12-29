"use client"

/**
 * A saved or deleted target shows in the Targets table at once; the achievement figures above it are server-rendered.
 * This shares the change with them so they never keep showing the old target while the page refreshes. A change is
 * pending only until the server payload matches it.
 */
import { createContext, useCallback, useContext, useMemo, useState } from "react"
import { pendingTargetChanges, type TargetChange, type TargetKey } from "@/lib/target-changes"
import type { TargetRow } from "./income-client"

/** The goal the card at the top asked to open: a new one, or the one to edit. The goals list owns the form and the save. */
export type GoalAsk = TargetRow | "new" | null
type Ctx = {
  pending: ReadonlyMap<string, TargetChange>
  publish: (id: string, change: TargetChange) => void
  asked: GoalAsk
  ask: (goal: GoalAsk) => void
}
const TargetLiveContext = createContext<Ctx>({ pending: new Map(), publish: () => {}, asked: null, ask: () => {} })

export function TargetLiveProvider({ data, children }: { data: TargetKey[]; children: React.ReactNode }) {
  const [changes, setChanges] = useState<ReadonlyMap<string, TargetChange>>(new Map())
  // A change the server has caught up with is forgotten, so a later edit from elsewhere is not overridden.
  const [seenData, setSeenData] = useState(data)
  if (data !== seenData) {
    setSeenData(data)
    const kept = pendingTargetChanges(changes, data)
    if (kept.size !== changes.size) setChanges(kept)
  }
  const publish = useCallback((id: string, change: TargetChange) => setChanges((m) => new Map(m).set(id, change)), [])
  const [asked, ask] = useState<GoalAsk>(null)
  const value = useMemo(() => ({ pending: pendingTargetChanges(changes, data), publish, asked, ask }), [changes, data, publish, asked])
  return <TargetLiveContext.Provider value={value}>{children}</TargetLiveContext.Provider>
}

export const useTargetLive = () => useContext(TargetLiveContext)

/** Shows `fallback` instead of a server-rendered target figure that no longer matches the saved targets. */
export function WhileTargetsPending({ fallback, children }: { fallback: React.ReactNode; children: React.ReactNode }) {
  return <>{useContext(TargetLiveContext).pending.size ? fallback : children}</>
}
