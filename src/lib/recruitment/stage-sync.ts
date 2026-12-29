/**
 * One truth for where a candidate is: their own stage is the step of their furthest job in progress. Every way to change one of the two
 * goes through here and changes the other in the same transaction: board, buttons and details (stageFollowsShares), the stage dialog,
 * the edit form and an import (sharesFollowStage). On Hold and a Joined that came without a job are left as staff put them.
 */
import "server-only"
import { and, desc, eq, isNull, lt, sql } from "drizzle-orm"
import type { DbOrTx } from "@/db"
import * as s from "@/db/schema"
import { vacanciesReady } from "@/db/schema-requirements"
import { audit } from "@/lib/audit"
import { BusinessRuleError } from "@/lib/business-development/rules"
import { today } from "@/lib/dates"
import { advanceLeadStage, recordIntermediateStages } from "@/lib/lead-milestones-db"
import { CANDIDATE_STEPS, candidateStep, JOIN_AFTER_SELECTED, progressAt, reachedStep, type CandidateStep } from "./vacancy-view"

type Step = (typeof CANDIDATE_STEPS)[number]
type Stage = typeof s.stageDefinitions.$inferSelect
type Actor = { id: string | null; email?: string | null }

/** The candidate stage each step of a shared CV stands for. */
export const STAGE_OF = { shared: "cv_shared", interview: "interview", selected: "selected", joined: "joined" } as const satisfies Record<Step, string>
const place = (step: CandidateStep) => CANDIDATE_STEPS.indexOf(step as Step)

const candidateStages = (db: DbOrTx, organisationId: string): Promise<Stage[]> =>
  db
    .select()
    .from(s.stageDefinitions)
    .where(and(eq(s.stageDefinitions.organisationId, organisationId), eq(s.stageDefinitions.leadType, "candidate")))

/** The step a stage stands for: its own, or the last one before it. -1 = before the CV was shared, null = beside the pipeline. */
function stepOfStage(stages: Stage[], stage: Stage): number | null {
  if (stage.category === "won") return place("joined")
  if (stage.rank === null) return null
  let at = -1
  for (const step of CANDIDATE_STEPS) {
    const own = stages.find((x) => x.key === STAGE_OF[step])
    if (step !== "joined" && own?.rank != null && own.rank <= stage.rank) at = place(step)
  }
  return at
}

/** A joining date belongs to someone who is joined. The history keeps the day. */
export function datesAfterMove(dates: Record<string, string>, from: Pick<Stage, "category" | "dateField"> | undefined, to: Pick<Stage, "category">) {
  if (from?.category !== "won" || to.category === "won" || !from.dateField) return dates
  const { [from.dateField]: left, ...rest } = dates
  return (void left, rest)
}

const sharesOf = (db: DbOrTx, organisationId: string, candidateLeadId: string) =>
  db
    .select({ share: s.candidateSubmissions, employer: s.leads.name })
    .from(s.candidateSubmissions)
    .innerJoin(s.leads, eq(s.leads.id, s.candidateSubmissions.employerLeadId))
    .where(and(eq(s.candidateSubmissions.organisationId, organisationId), eq(s.candidateSubmissions.candidateLeadId, candidateLeadId)))

/**
 * Where a newly shared CV starts. Without any job on record the candidate's own stage is all that is known: someone at Interview, typed or
 * imported, is at the interview for this first job. Joined is never assumed.
 */
export async function firstShareProgress(
  db: DbOrTx,
  organisationId: string,
  candidateLeadId: string,
  start: { interviewStage: string; outcome: string },
) {
  if ((await sharesOf(db, organisationId, candidateLeadId)).length) return start
  const [lead] = await db.select({ stageId: s.leads.stageId }).from(s.leads).where(eq(s.leads.id, candidateLeadId))
  const stages = await candidateStages(db, organisationId)
  const stage = stages.find((x) => x.id === lead?.stageId)
  const at = stage && stage.category === "open" ? stepOfStage(stages, stage) : null
  return at === null || at <= 0 ? start : progressAt(start, CANDIDATE_STEPS[at])
}

/** After a CV was shared or moved: `leftJoined` = it was joined before, `reopened` = it is in progress again. */
export async function stageFollowsShares(
  db: DbOrTx,
  organisationId: string,
  candidateLeadId: string,
  date: string,
  { leftJoined = false, reopened = false } = {},
) {
  const shares = (await sharesOf(db, organisationId, candidateLeadId)).map((x) => x.share)
  const live = shares.filter((x) => candidateStep(x) !== "out")
  if (!shares.length) return
  // With nothing in progress the candidate stays at what they reached.
  const at = Math.max(...(live.length ? live : shares).map((x) => place(reachedStep(x))))
  const [lead] = await db
    .select()
    .from(s.leads)
    .where(and(eq(s.leads.id, candidateLeadId), eq(s.leads.organisationId, organisationId)))
  const stages = await candidateStages(db, organisationId)
  const now = stages.find((x) => x.id === lead?.stageId)
  const to = stages.find((x) => x.isActive && x.key === STAGE_OF[CANDIDATE_STEPS[at]])
  if (!lead || !now || !to || now.id === to.id || now.category === "on_hold") return
  if (now.category === "lost" && !(reopened && live.length)) return
  if (now.category === "won" && !leftJoined) return
  const step = stepOfStage(stages, now)
  if (step === at) return
  if (now.category === "open" && (step ?? -1) < at) {
    if (live.length) await advanceLeadStage(db, organisationId, candidateLeadId, "candidate", to.key, date)
    return
  }
  await db
    .update(s.leads)
    .set({ stageId: to.id, milestoneDates: datesAfterMove(lead.milestoneDates, now, to), updatedAt: new Date() })
    .where(and(eq(s.leads.id, candidateLeadId), eq(s.leads.organisationId, organisationId)))
  if (now.rank === null && to.rank !== null)
    await recordIntermediateStages(db, candidateLeadId, "candidate", 0, to.rank, "baseline", today(), undefined, organisationId)
  await db
    .insert(s.leadStageEvents)
    .values({ organisationId, leadId: candidateLeadId, stageId: to.id, eventSource: "confirmed", eventDate: today() })
    .onConflictDoNothing()
}

/**
 * A CV share made by mistake is about to be deleted: takes back the stage it gave the candidate. What it wrote to the stage history carries
 * the share's own creation time (one transaction). Another job in progress still proves that history, so it is handed over to that one.
 */
export async function stageUndoesShare(db: DbOrTx, organisationId: string, share: { id: string; candidateLeadId: string }) {
  const createdAt = (id: string) => sql`(SELECT x.created_at FROM ${s.candidateSubmissions} x WHERE x.id = ${id})`
  const events = and(eq(s.leadStageEvents.organisationId, organisationId), eq(s.leadStageEvents.leadId, share.candidateLeadId))
  const own = and(events, isNull(s.leadStageEvents.batchId), eq(s.leadStageEvents.createdAt, createdAt(share.id)))
  if (!(await db.select({ id: s.leadStageEvents.id }).from(s.leadStageEvents).where(own).limit(1)).length) return
  const heir = (await sharesOf(db, organisationId, share.candidateLeadId)).find((x) => x.share.id !== share.id && candidateStep(x.share) !== "out")
  if (heir) {
    await db.update(s.leadStageEvents).set({ createdAt: createdAt(heir.share.id) }).where(own)
    return
  }
  const [before] = await db
    .select({ stageId: s.leadStageEvents.stageId })
    .from(s.leadStageEvents)
    .where(and(events, lt(s.leadStageEvents.createdAt, createdAt(share.id))))
    .orderBy(desc(s.leadStageEvents.createdAt), desc(s.leadStageEvents.id))
    .limit(1)
  await db.delete(s.leadStageEvents).where(own)
  const [lead] = await db
    .select()
    .from(s.leads)
    .where(and(eq(s.leads.id, share.candidateLeadId), eq(s.leads.organisationId, organisationId)))
  const stages = await candidateStages(db, organisationId)
  const now = stages.find((x) => x.id === lead?.stageId)
  // Moved elsewhere since (On Hold, Lost): that was staff's own choice and stays.
  if (!lead || now?.key !== STAGE_OF.shared) return
  const to = stages.find((x) => x.id === before?.stageId) ?? stages.filter((x) => x.isActive).sort((a, b) => a.sortOrder - b.sortOrder)[0]
  const { [now.dateField ?? ""]: given, ...milestoneDates } = lead.milestoneDates
  void given
  await db
    .update(s.leads)
    .set({ stageId: to.id, milestoneDates, updatedAt: new Date() })
    .where(and(eq(s.leads.id, lead.id), eq(s.leads.organisationId, organisationId)))
}

const names = (list: { employer: string }[]) => [...new Set(list.map((x) => x.employer))].join(" and ")

/**
 * After the candidate's own stage was changed: their jobs follow, or the change is refused with where to make it instead when the stage
 * alone does not say which job is meant. `strict: false` (imports) leaves the jobs alone then.
 */
export async function sharesFollowStage(
  db: DbOrTx,
  organisationId: string,
  actor: Actor,
  lead: { id: string; name: string },
  fromId: number,
  toId: number,
  { strict = true } = {},
) {
  if (fromId === toId || !(await vacanciesReady(db))) return
  const stages = await candidateStages(db, organisationId)
  const from = stages.find((x) => x.id === fromId)
  const to = stages.find((x) => x.id === toId)
  if (!to) return
  const live = (await sharesOf(db, organisationId, lead.id)).filter((x) => candidateStep(x.share) !== "out")
  const move = async (list: typeof live, step: CandidateStep) => {
    for (const { share } of list) {
      const next = progressAt(share, step)
      await db
        .update(s.candidateSubmissions)
        .set({ ...next, updatedBy: actor.id, updatedAt: new Date() })
        .where(and(eq(s.candidateSubmissions.id, share.id), eq(s.candidateSubmissions.organisationId, organisationId)))
      await audit(
        {
          organisationId,
          userId: actor.id,
          userEmail: actor.email,
          action: "candidate_submission.update",
          entity: "candidate_submission",
          entityId: share.id,
          details: { from: { interviewStage: share.interviewStage, outcome: share.outcome }, to: next, because: "candidate stage changed" },
        },
        db,
      )
    }
  }
  const refuse = (message: string) => {
    if (strict) throw new BusinessRuleError(message)
  }
  const at = live.map((x) => place(candidateStep(x.share)))
  const furthest = Math.max(-1, ...at)
  const target = stepOfStage(stages, to)

  if (to.category === "lost") return move(live, "out")
  // On hold: the jobs wait as they are, but nobody is joined and on hold.
  if (target === null) return from?.category === "won" ? move(live.filter((_, i) => at[i] === place("joined")), "selected") : undefined
  if (target === place("joined")) {
    if (furthest === target) return
    const selected = live.filter((_, i) => at[i] === place("selected"))
    if (selected.length === 1) return move(selected, "joined")
    if (!strict) return
    if (selected.length > 1) return refuse(`${lead.name} is selected by ${names(selected)}. Open their Jobs tab and press Joined on the job they took.`)
    return refuse(
      live.length
        ? `${JOIN_AFTER_SELECTED} Open ${lead.name}'s Jobs tab, press Selected on the job, then Joined.`
        : `Which job did ${lead.name} join? Open their Jobs tab, share the CV for that job and move it to Selected, then Joined. The employer is then on record.`,
    )
  }
  if (!live.length || target === furthest) return
  if (target < 0)
    return refuse(`${lead.name}'s CV is with ${names(live)}. Open their Jobs tab and choose Not selected or Candidate withdrew first.`)
  if (target < furthest) return move(live.filter((_, i) => at[i] > target), CANDIDATE_STEPS[target])
  if (live.length === 1) return move(live, CANDIDATE_STEPS[target])
  return refuse(`${lead.name} has ${live.length} jobs in progress (${names(live)}). Open their Jobs tab and press ${to.label} on the right one.`)
}
