/** Wording of the stage history and of how a record came to exist. A record typed in by staff was never imported, so it must not say so. */
import { formatDate } from "@/lib/dates"
import { EVENT_SOURCE_LABEL, type EventSource } from "@/lib/domain"

export type StageEvent = { source: string; date: string; from: string | null; imported: boolean }

/** How a recruitment record was created: every import stores its batch on the records it creates, everything else is the entry form. */
export type LeadOrigin = { imported: boolean; at: string }

export const originText = (o: LeadOrigin) => (o.imported ? "Created by an import" : "Created manually")

/** `entry`: the first stage of a record staff created themselves, so the stage it was entered at and not a later, confirmed move. */
export function stageEventText(e: StageEvent, { entry = false }: { entry?: boolean } = {}): { when: string; badge: string } {
  if (e.source === "inferred")
    return {
      when: e.from ? `Sometime between ${formatDate(e.from)} and ${formatDate(e.date)}` : `Before ${formatDate(e.date)}`,
      badge: EVENT_SOURCE_LABEL.inferred,
    }
  if (e.source === "observed" && e.from) return { when: `Between ${formatDate(e.from)} and ${formatDate(e.date)}`, badge: observedBadge(e) }
  if (e.source === "baseline")
    return e.imported
      ? { when: `Already at this stage on ${formatDate(e.date)} (first import)`, badge: EVENT_SOURCE_LABEL.baseline }
      : { when: `Already at this stage on ${formatDate(e.date)} (record created manually)`, badge: "Created manually" }
  if (e.source === "observed") return { when: formatDate(e.date), badge: observedBadge(e) }
  if (!e.imported) return { when: formatDate(e.date), badge: entry ? "Created manually" : "Entered by staff" }
  return { when: formatDate(e.date), badge: EVENT_SOURCE_LABEL[e.source as EventSource] }
}

const observedBadge = (e: StageEvent) => (e.imported ? EVENT_SOURCE_LABEL.observed : "Moved in an edit")

const SOURCE_STRENGTH: Record<string, number> = { confirmed: 3, observed: 2, baseline: 1, inferred: 0 }

/**
 * One history row per stage reached. The same stage could be written by several paths — a milestone date
 * (confirmed), a stage move (observed/baseline) and the intermediates of a later jump (inferred) — and
 * showed as duplicate/orphan rows for one arrival. Keep the strongest record of each stage+date, and drop
 * an inferred row whenever the stage has a real record at any date. Genuine re-entries (same stage,
 * different dates, real sources) are kept.
 */
export function dedupeStageEvents<T extends StageEvent & { stage: string }>(events: readonly T[]): T[] {
  const realStages = new Set(events.filter((e) => e.source !== "inferred").map((e) => e.stage))
  const byStageDate = new Map<string, T>()
  for (const e of events) {
    if (e.source === "inferred" && realStages.has(e.stage)) continue
    const key = `${e.stage}\n${e.date}`
    const kept = byStageDate.get(key)
    if (!kept || (SOURCE_STRENGTH[e.source] ?? 0) > (SOURCE_STRENGTH[kept.source] ?? 0)) byStageDate.set(key, e)
  }
  const keep = new Set(byStageDate.values())
  return events.filter((e) => keep.has(e))
}
