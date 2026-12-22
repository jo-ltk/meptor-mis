/** Wording of the stage history. A record typed in by staff was never imported, so it must not say so. */
import { formatDate } from "@/lib/dates"
import { EVENT_SOURCE_LABEL, type EventSource } from "@/lib/domain"

export type StageEvent = { source: string; date: string; from: string | null; imported: boolean }

export function stageEventText(e: StageEvent): { when: string; badge: string } {
  if (e.source === "observed" && e.from) return { when: `Between ${formatDate(e.from)} and ${formatDate(e.date)}`, badge: observedBadge(e) }
  if (e.source === "baseline")
    return e.imported
      ? { when: `Already at this stage on ${formatDate(e.date)} (first import)`, badge: EVENT_SOURCE_LABEL.baseline }
      : { when: `Already at this stage on ${formatDate(e.date)} (record created manually)`, badge: "Created manually" }
  return { when: formatDate(e.date), badge: e.source === "observed" ? observedBadge(e) : EVENT_SOURCE_LABEL[e.source as EventSource] }
}

const observedBadge = (e: StageEvent) => (e.imported ? EVENT_SOURCE_LABEL.observed : "Moved in an edit")
