"use server"

import { and, eq } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { z } from "zod"
import type { Tx } from "@/db"
import { requireCurrentOrgId } from "@/db/rls"
import * as s from "@/db/schema"
import { runAction } from "@/lib/api"
import { audit } from "@/lib/audit"
import { BusinessRuleError } from "@/lib/business-development/rules"
import { formatDate, isISODate, today } from "@/lib/dates"
import { checkLeadDates } from "@/lib/lead-milestones"
import { recordIntermediateStages } from "@/lib/lead-milestones-db"
import { closePendingSubmissions } from "@/lib/recruitment/service"
import { requireLeadTypeModule, requirePermission } from "@/lib/session"

const GONE = "This candidate could not be found."
const token = {
  id: z.uuid(GONE),
  version: z.iso.datetime({ message: "This page is out of date. Reload it and try again." }),
}
const stageInput = z.object({
  ...token,
  stageId: z.coerce.number({ error: "Choose a stage." }).int().positive("Choose a stage."),
  date: z.string().refine(isISODate, "Enter the date the stage changed."),
  reason: z.string().trim().max(500, "Keep the reason under 500 characters."),
})
const followUpInput = z.object({
  ...token,
  date: z.string().refine(isISODate, "Choose a follow-up date."),
})

function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const p = schema.safeParse(input)
  if (!p.success) throw new BusinessRuleError(p.error.issues[0].message)
  return p.data
}

/** The candidate, locked until the save ends, in the version the person was looking at. */
async function lockCandidate(tx: Tx, id: string, version: string) {
  const [lead] = await tx
    .select()
    .from(s.leads)
    .where(and(eq(s.leads.id, id), eq(s.leads.organisationId, requireCurrentOrgId()), eq(s.leads.leadType, "candidate")))
    .for("update")
  if (!lead) throw new BusinessRuleError(GONE)
  if (lead.archivedAt) throw new BusinessRuleError("This candidate is archived. An administrator must restore the record first.")
  if (lead.updatedAt.getTime() !== Date.parse(version))
    throw new BusinessRuleError("Someone else changed this candidate after you opened the page. Reload to see the changes, then try again.")
  return lead
}

/** Later than the copy it replaces even within the same millisecond, so the page can always tell which one is newer. */
const nextVersion = (before: Date) => new Date(Math.max(Date.now(), before.getTime() + 1))

function revalidateCandidate() {
  for (const p of [
    "/dashboard/candidates",
    "/dashboard/candidates/statistics",
    "/dashboard",
    "/dashboard/weekly",
    "/dashboard/monthly",
    "/dashboard/income",
    "/dashboard/meta-ads",
    "/dashboard/google-ads",
    "/dashboard/follow-ups",
    "/dashboard/vacancies",
    "/dashboard/reports",
    "/dashboard/admin/audit",
  ])
    revalidatePath(p)
}

/**
 * Moves one candidate to another stage without the full edit form. Same rules and history as a stage change made there:
 * stages passed through are recorded, a closed candidate has no open CV share, and joined or closed clears the follow-up.
 */
export async function changeCandidateStage(input: { id: string; version: string; stageId: number; date: string; reason: string }) {
  return runAction(async (tx) => {
    const user = await requirePermission("imports:manage")
    await requireLeadTypeModule("candidate")
    const p = parse(stageInput, input)
    const orgId = requireCurrentOrgId()
    const lead = await lockCandidate(tx, p.id, p.version)
    if (lead.stageId === p.stageId) throw new BusinessRuleError("The candidate is already at this stage. Choose another one.")
    const stages = await tx
      .select()
      .from(s.stageDefinitions)
      .where(and(eq(s.stageDefinitions.organisationId, orgId), eq(s.stageDefinitions.leadType, "candidate")))
    const stage = stages.find((x) => x.id === p.stageId && x.isActive)
    if (!stage) throw new BusinessRuleError("This stage is no longer available. Reload the page and choose another one.")
    const problem = checkLeadDates("candidate", {}, lead.enquiryDate, today(), [{ label: "Date", value: p.date }])
    if (problem) throw new BusinessRuleError(problem)

    const from = stages.find((x) => x.id === lead.stageId)
    const terminal = stage.category === "won" || stage.category === "lost"
    const updatedAt = nextVersion(lead.updatedAt)
    const nextFollowUp = terminal ? null : lead.nextFollowUpDate
    const reason = stage.category === "lost" && p.reason ? p.reason : lead.nonConversionReason
    // The date of a stage that has its own date field (CV shared, interview…) is filled in, never overwritten.
    const milestoneDates =
      stage.dateField && !lead.milestoneDates[stage.dateField]
        ? { ...lead.milestoneDates, [stage.dateField]: p.date }
        : lead.milestoneDates
    await tx
      .update(s.leads)
      .set({ stageId: stage.id, milestoneDates, nextFollowUpDate: nextFollowUp, nonConversionReason: reason, updatedAt })
      .where(and(eq(s.leads.id, lead.id), eq(s.leads.organisationId, orgId)))
    if (stage.category === "lost") await closePendingSubmissions(tx, orgId, lead.id, "candidate", "rejected")
    if (from?.rank != null && stage.rank != null && stage.rank > from.rank)
      await recordIntermediateStages(tx, lead.id, "candidate", from.rank, stage.rank, "observed", p.date, lead.enquiryDate)
    await tx
      .insert(s.leadStageEvents)
      .values({ organisationId: orgId, leadId: lead.id, stageId: stage.id, eventSource: "confirmed", eventDate: p.date })
      .onConflictDoNothing()
    await audit(
      {
        userId: user.id,
        userEmail: user.email,
        action: "candidate.update.manual",
        entity: "lead",
        entityId: lead.id,
        details: {
          before: { stageId: lead.stageId, nextFollowUpDate: lead.nextFollowUpDate, nonConversionReason: lead.nonConversionReason },
          after: { stageId: stage.id, nextFollowUpDate: nextFollowUp, nonConversionReason: reason, stageDate: p.date },
        },
      },
      tx,
    )
    revalidateCandidate()
    return { stageId: stage.id, stage: stage.label, stageCategory: stage.category, nextFollowUp, version: updatedAt.toISOString() }
  })
}

/** Plans the next follow-up or moves it to another date. Completing one is completeLeadFollowUpAction. */
export async function setCandidateFollowUp(input: { id: string; version: string; date: string }) {
  return runAction(async (tx) => {
    const user = await requirePermission("imports:manage")
    await requireLeadTypeModule("candidate")
    const p = parse(followUpInput, input)
    const orgId = requireCurrentOrgId()
    const lead = await lockCandidate(tx, p.id, p.version)
    if (p.date < today()) throw new BusinessRuleError("The follow-up can't be in the past. Choose today or a later date.")
    const [stage] = await tx
      .select({ label: s.stageDefinitions.label, category: s.stageDefinitions.category })
      .from(s.stageDefinitions)
      .where(eq(s.stageDefinitions.id, lead.stageId))
    if (stage?.category === "won" || stage?.category === "lost")
      throw new BusinessRuleError(`This candidate is at “${stage.label}”, so there is nothing to follow up. Change the stage first.`)
    if (lead.nextFollowUpDate === p.date) throw new BusinessRuleError(`The follow-up is already on ${formatDate(p.date)}.`)
    const updatedAt = nextVersion(lead.updatedAt)
    await tx
      .update(s.leads)
      .set({ nextFollowUpDate: p.date, updatedAt })
      .where(and(eq(s.leads.id, lead.id), eq(s.leads.organisationId, orgId)))
    await audit(
      {
        userId: user.id,
        userEmail: user.email,
        action: "candidate.update.manual",
        entity: "lead",
        entityId: lead.id,
        details: { before: { nextFollowUpDate: lead.nextFollowUpDate }, after: { nextFollowUpDate: p.date } },
      },
      tx,
    )
    revalidateCandidate()
    return { nextFollowUp: p.date, version: updatedAt.toISOString() }
  })
}
