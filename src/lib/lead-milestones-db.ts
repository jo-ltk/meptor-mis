import "server-only"
import { and, eq, inArray, or } from "drizzle-orm"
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
  if (Object.keys(next).length === 0) return new Set<number>()

  // Only stages for the date fields actually entered (was: every stage of the type on each save
  // that carried a milestone date). Tenant RLS scopes the rows to the active organisation.
  const stages = await db
    .select({ id: s.stageDefinitions.id, dateField: s.stageDefinitions.dateField, isActive: s.stageDefinitions.isActive })
    .from(s.stageDefinitions)
    .where(
      and(
        eq(s.stageDefinitions.leadType, leadType),
        inArray(s.stageDefinitions.dateField, Object.keys(next)),
      ),
    )
  const touched = new Set<number>()
  const deletions = []
  const inserts: (typeof s.leadStageEvents.$inferInsert)[] = []
  for (const [key, date] of Object.entries(next)) {
    const stage = stages.find((x) => x.dateField === key && x.isActive)
    if (!stage) continue
    const old = previous[key]
    if (old && old !== date) {
      deletions.push(
        and(
          eq(s.leadStageEvents.leadId, leadId),
          eq(s.leadStageEvents.stageId, stage.id),
          eq(s.leadStageEvents.eventSource, "confirmed"),
          eq(s.leadStageEvents.eventDate, old),
        ),
      )
    }
    inserts.push({ organisationId: requireCurrentOrgId(), leadId, stageId: stage.id, eventSource: "confirmed", eventDate: date })
    touched.add(stage.id)
  }
  if (deletions.length) await db.delete(s.leadStageEvents).where(or(...deletions))
  if (inserts.length) await db.insert(s.leadStageEvents).values(inserts).onConflictDoNothing()
  return touched
}

/**
 * A lead that jumps stages (New Enquiry → Screening, or entered directly at a later stage) passed through the
 * stages in between, Contacted included. Without this the stage history silently skipped them. Intermediates
 * already in the history are left alone; `baseline` (entered at a later stage, date unknown) is never counted
 * as reached in a period, `observed` (moved forward in an edit) is dated with the move.
 */
export async function recordIntermediateStages(
  db: DbOrTx,
  leadId: string,
  leadType: LeadType,
  fromRank: number,
  toRank: number,
  eventSource: "baseline" | "observed",
  eventDate: string,
  observedFrom?: string,
) {
  if (toRank - fromRank < 2) return
  const stages = await db
    .select({ id: s.stageDefinitions.id, rank: s.stageDefinitions.rank })
    .from(s.stageDefinitions)
    .where(and(eq(s.stageDefinitions.leadType, leadType), eq(s.stageDefinitions.isActive, true)))
  const between = stages.filter((x) => x.rank !== null && x.rank > fromRank && x.rank < toRank)
  if (!between.length) return
  const existing = await db
    .select({ stageId: s.leadStageEvents.stageId })
    .from(s.leadStageEvents)
    .where(eq(s.leadStageEvents.leadId, leadId))
  const seen = new Set(existing.map((x) => x.stageId))
  const inserts = between
    .filter((x) => !seen.has(x.id))
    .map((x) => ({
      organisationId: requireCurrentOrgId(),
      leadId,
      stageId: x.id,
      eventSource,
      eventDate,
      observedFrom: eventSource === "observed" ? (observedFrom ?? null) : null,
    }))
  if (inserts.length) await db.insert(s.leadStageEvents).values(inserts).onConflictDoNothing()
}
