import "server-only"
import { and, eq } from "drizzle-orm"
import * as s from "@/db/schema"
import type { DbOrTx } from "@/db"
import { requireCurrentOrgId } from "@/db/rls"
import type { LeadType } from "@/lib/domain"

/**
 * Stores milestone dates entered by hand as confirmed stage events (the same history an import with date columns writes).
 * `previous` holds the dates already recorded on the lead; a date that is corrected replaces its old confirmed event.
 * Returns the stage ids that received an event, so callers can skip a duplicate "stage changed today" event.
 */
export async function recordMilestoneEvents(
  db: DbOrTx,
  leadId: string,
  leadType: LeadType,
  previous: Record<string, string | null | undefined>,
  next: Record<string, string>,
) {
  const stages = await db.select().from(s.stageDefinitions).where(eq(s.stageDefinitions.leadType, leadType))
  const touched = new Set<number>()
  for (const [key, date] of Object.entries(next)) {
    const stage = stages.find((x) => x.dateField === key && x.isActive)
    if (!stage) continue
    const old = previous[key]
    if (old && old !== date) {
      await db
        .delete(s.leadStageEvents)
        .where(
          and(
            eq(s.leadStageEvents.leadId, leadId),
            eq(s.leadStageEvents.stageId, stage.id),
            eq(s.leadStageEvents.eventSource, "confirmed"),
            eq(s.leadStageEvents.eventDate, old),
          ),
        )
    }
    await db
      .insert(s.leadStageEvents)
      .values({ organisationId: requireCurrentOrgId(), leadId, stageId: stage.id, eventSource: "confirmed", eventDate: date })
      .onConflictDoNothing()
    touched.add(stage.id)
  }
  return touched
}
