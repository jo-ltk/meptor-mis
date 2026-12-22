/** Target edits not yet reflected by the server payload, and how they change the achievement rows meanwhile. */
export type TargetKey = { id: string; periodType: string; periodStart: string; incomeType: string; currency: string; amount: number }
/** `null`: the target was deleted. */
export type TargetChange = TargetKey | null

const sameSlot = (a: TargetKey, b: { periodType: string; periodStart: string; incomeType: string; currency: string }) =>
  a.periodType === b.periodType && a.periodStart === b.periodStart && a.incomeType === b.incomeType && a.currency === b.currency

export function pendingTargetChanges(changes: ReadonlyMap<string, TargetChange>, data: readonly TargetKey[]) {
  const byId = new Map(data.map((t) => [t.id, t]))
  return new Map(
    [...changes].filter(([id, change]) => {
      const fresh = byId.get(id)
      if (change === null) return !!fresh
      return !fresh || fresh.amount !== change.amount || !sameSlot(fresh, change)
    }),
  )
}

type ProgressLike = {
  id: string
  periodType: string
  periodStart: string
  incomeType: string
  currency: string
  target: number
  collected: number
  achievement: number | null
  shortfall: number
}

/**
 * Achievement rows with pending changes applied: an amount change is recomputed exactly; a deleted target, or one moved
 * to another period / type / currency (collected income unknown here), leaves the table until the server answers.
 */
export function applyTargetChanges<T extends ProgressLike>(rows: readonly T[], pending: ReadonlyMap<string, TargetChange>): T[] {
  return rows.flatMap((r) => {
    if (!pending.has(r.id)) return [r]
    const change = pending.get(r.id)
    if (!change || !sameSlot(change, r)) return []
    return [
      {
        ...r,
        target: change.amount,
        achievement: change.amount > 0 ? Math.round((1000 * r.collected) / change.amount) / 10 : null,
        shortfall: Math.max(0, Math.round((change.amount - r.collected) * 100) / 100),
      },
    ]
  })
}
