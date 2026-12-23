import "server-only"
import { and, eq, inArray, or } from "drizzle-orm"
import * as s from "@/db/schema"
import type { DbOrTx } from "@/db"
import { requireCurrentOrgId } from "@/db/rls"
import type { LeadType } from "@/lib/domain"
import { highestMilestoneStage } from "@/lib/lead-milestones"

/**
 * The stage a save should land on: the chosen stage, advanced to the furthest milestone date entered
 * when that is ahead of it (a joining date with stage Selected must not leave a Joined history row on
 * a candidate who still shows as Selected).
 */
export async function stageForMilestones<T extends { id: number; rank: number | null; label: string }>(
  db: DbOrTx,
  organisationId: string,
  leadType: LeadType,
  chosen: T,
  dates: Record<string, string>,
): Promise<T> {
  if (!Object.keys(dates).length) return chosen
  const stages = await db
    .select()
    .from(s.stageDefinitions)
    .where(
      and(
        eq(s.stageDefinitions.leadType, leadType),
        eq(s.stageDefinitions.isActive, true),
        eq(s.stageDefinitions.organisationId, organisationId),
      ),
    )
  const furthest = highestMilestoneStage(stages, dates)
  return furthest && furthest.rank !== null && (chosen.rank === null || furthest.rank > chosen.rank)
    ? (furthest as T)
    : chosen
}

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
    // A real date for this stage replaces any inferred "passed through" row for it: keeping both
    // showed the same arrival twice in the history.
    deletions.push(
      and(
        eq(s.leadStageEvents.leadId, leadId),
        eq(s.leadStageEvents.stageId, stage.id),
        eq(s.leadStageEvents.eventSource, "inferred"),
      ),
    )
    inserts.push({ organisationId: requireCurrentOrgId(), leadId, stageId: stage.id, eventSource: "confirmed", eventDate: date })
    touched.add(stage.id)
  }
  if (deletions.length) await db.delete(s.leadStageEvents).where(or(...deletions))
  if (inserts.length) await db.insert(s.leadStageEvents).values(inserts).onConflictDoNothing()
  return touched
}

/**
 * A lead that jumps stages (New Enquiry → Screening, or entered directly at a later stage) presumably passed
 * through the stages in between, Contacted included — but nobody recorded that. Intermediates are stored as
 * "inferred" so history labels them as such, never as an actual move. Entered at a later stage (date unknown,
 * no observedFrom) is never counted as reached in a period; moved forward in an edit is dated with the move.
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
  organisationId?: string,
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
      organisationId: organisationId ?? requireCurrentOrgId(),
      leadId,
      stageId: x.id,
      eventSource: "inferred",
      eventDate,
      observedFrom: eventSource === "observed" ? (observedFrom ?? null) : null,
    }))
  if (inserts.length) await db.insert(s.leadStageEvents).values(inserts).onConflictDoNothing()
}

/**
 * Move a lead forward to the stage an action proves it reached (CV shared, interview, selected, joined).
 * Forward only, and never out of a side/won stage: sharing a CV for a candidate already at Interview
 * must not drag them back, and a Joined/Lost record stays where staff put it. The milestone date and
 * stage history move with it, intermediates included, in the caller's transaction.
 */
export async function advanceLeadStage(
  db: DbOrTx,
  organisationId: string,
  leadId: string,
  leadType: LeadType,
  stageKey: string,
  eventDate: string,
): Promise<boolean> {
  const [lead] = await db
    .select({ stageId: s.leads.stageId, enquiryDate: s.leads.enquiryDate, milestoneDates: s.leads.milestoneDates })
    .from(s.leads)
    .where(and(eq(s.leads.id, leadId), eq(s.leads.organisationId, organisationId), eq(s.leads.leadType, leadType)))
  if (!lead) return false
  const stages = await db
    .select({
      id: s.stageDefinitions.id,
      key: s.stageDefinitions.key,
      rank: s.stageDefinitions.rank,
      category: s.stageDefinitions.category,
      dateField: s.stageDefinitions.dateField,
      isActive: s.stageDefinitions.isActive,
    })
    .from(s.stageDefinitions)
    .where(and(eq(s.stageDefinitions.leadType, leadType), eq(s.stageDefinitions.organisationId, organisationId)))
  const current = stages.find((x) => x.id === lead.stageId)
  const target = stages.find((x) => x.key === stageKey && x.isActive)
  if (!current || !target || current.rank === null || target.rank === null) return false
  if (current.category !== "open" || target.rank <= current.rank) return false
  const date = eventDate < lead.enquiryDate ? lead.enquiryDate : eventDate
  const milestoneDates = { ...(lead.milestoneDates ?? {}) }
  if (target.dateField && (!milestoneDates[target.dateField] || date < milestoneDates[target.dateField]))
    milestoneDates[target.dateField] = date
  await db
    .update(s.leads)
    .set({
      stageId: target.id,
      milestoneDates,
      // Joined/converted: nothing left to follow up.
      ...(target.category === "won" || target.category === "lost" ? { nextFollowUpDate: null } : {}),
      updatedAt: new Date(),
    })
    .where(and(eq(s.leads.id, leadId), eq(s.leads.organisationId, organisationId)))
  await recordIntermediateStages(db, leadId, leadType, current.rank, target.rank, "observed", date, lead.enquiryDate, organisationId)
  await db
    .insert(s.leadStageEvents)
    .values({ organisationId, leadId, stageId: target.id, eventSource: "confirmed", eventDate: date })
    .onConflictDoNothing()
  return true
}
