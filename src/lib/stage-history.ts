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
