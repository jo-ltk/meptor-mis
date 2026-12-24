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
import { addConversation, NOTES_MAX } from "@/lib/recruitment/employer-view"
import { candidateChoices } from "@/lib/recruitment/service"
import { requireLeadTypeModule, requireModule, requirePermission } from "@/lib/session"

const GONE = "This employer could not be found."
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
  /** The planned follow-up has taken place. False only plans, moves or adds a note. */
  done: z.boolean(),
  note: z.string().trim().max(1000, "Keep the note under 1,000 characters."),
  nextDate: z.union([z.literal(""), z.string().refine(isISODate, "Choose a valid follow-up date.")]),
})
const choicesInput = z.object({
  employerLeadId: z.uuid(GONE),
  vacancyId: z.union([z.literal(""), z.uuid("This vacancy could not be found.")]),
  search: z.string().trim().max(200),
})

function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const p = schema.safeParse(input)
  if (!p.success) throw new BusinessRuleError(p.error.issues[0].message)
  return p.data
}

/** The employer, locked until the save ends, in the version the person was looking at. */
async function lockEmployer(tx: Tx, id: string, version: string) {
  const [lead] = await tx
    .select()
    .from(s.leads)
    .where(and(eq(s.leads.id, id), eq(s.leads.organisationId, requireCurrentOrgId()), eq(s.leads.leadType, "employer")))
    .for("update")
  if (!lead) throw new BusinessRuleError(GONE)
  if (lead.archivedAt) throw new BusinessRuleError("This employer is archived. An administrator must restore the record first.")
  if (lead.updatedAt.getTime() !== Date.parse(version))
    throw new BusinessRuleError("Someone else changed this employer after you opened the page. Reload to see the changes, then try again.")
  return lead
}

/** Later than the copy it replaces even within the same millisecond, so the page can always tell which one is newer. */
const nextVersion = (before: Date) => new Date(Math.max(Date.now(), before.getTime() + 1))

function revalidateEmployer() {
  for (const p of [
    "/dashboard/employers",
    "/dashboard/employers/statistics",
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
 * Moves one employer to another stage without the full edit form. Same rules and history as a stage
 * change made there: stages passed through are recorded, and placed or closed clears the follow-up.
 */
export async function changeEmployerStage(input: { id: string; version: string; stageId: number; date: string; reason: string }) {
  return runAction(async (tx) => {
    const user = await requirePermission("imports:manage")
    await requireLeadTypeModule("employer")
    const p = parse(stageInput, input)
    const orgId = requireCurrentOrgId()
    const lead = await lockEmployer(tx, p.id, p.version)
    if (lead.stageId === p.stageId) throw new BusinessRuleError("The employer is already at this stage. Choose another one.")
    const stages = await tx
      .select()
      .from(s.stageDefinitions)
      .where(and(eq(s.stageDefinitions.organisationId, orgId), eq(s.stageDefinitions.leadType, "employer")))
    const stage = stages.find((x) => x.id === p.stageId && x.isActive)
    if (!stage) throw new BusinessRuleError("This stage is no longer available. Reload the page and choose another one.")
    const problem = checkLeadDates("employer", {}, lead.enquiryDate, today(), [{ label: "Date", value: p.date }])
    if (problem) throw new BusinessRuleError(problem)

    const from = stages.find((x) => x.id === lead.stageId)
    const terminal = stage.category === "won" || stage.category === "lost"
    const updatedAt = nextVersion(lead.updatedAt)
    const nextFollowUp = terminal ? null : lead.nextFollowUpDate
    const reason = stage.category === "lost" && p.reason ? p.reason : lead.nonConversionReason
    // The date of a stage that has its own date field (proposal, agreement…) is filled in, never overwritten.
    const milestoneDates =
      stage.dateField && !lead.milestoneDates[stage.dateField] ? { ...lead.milestoneDates, [stage.dateField]: p.date } : lead.milestoneDates
    await tx
      .update(s.leads)
      .set({ stageId: stage.id, milestoneDates, nextFollowUpDate: nextFollowUp, nonConversionReason: reason, updatedAt })
      .where(and(eq(s.leads.id, lead.id), eq(s.leads.organisationId, orgId)))
    if (from?.rank != null && stage.rank != null && stage.rank > from.rank)
      await recordIntermediateStages(tx, lead.id, "employer", from.rank, stage.rank, "observed", p.date, lead.enquiryDate)
    await tx
      .insert(s.leadStageEvents)
      .values({ organisationId: orgId, leadId: lead.id, stageId: stage.id, eventSource: "confirmed", eventDate: p.date })
      .onConflictDoNothing()
    await audit(
      {
        userId: user.id,
        userEmail: user.email,
        action: "employer.update.manual",
        entity: "lead",
        entityId: lead.id,
        details: {
          before: { stageId: lead.stageId, nextFollowUpDate: lead.nextFollowUpDate, nonConversionReason: lead.nonConversionReason },
          after: { stageId: stage.id, nextFollowUpDate: nextFollowUp, nonConversionReason: reason, stageDate: p.date },
        },
      },
      tx,
    )
    revalidateEmployer()
    return { stageId: stage.id, stage: stage.label, stageCategory: stage.category, nextFollowUp, version: updatedAt.toISOString() }
  })
}

/**
 * One save for "I spoke to them": what was said (kept as a dated line in the notes) and when to follow up next. `done` completes
 * the planned follow-up, exactly like Complete on the Follow-ups page.
 */
export async function saveEmployerFollowUp(input: { id: string; version: string; done: boolean; note: string; nextDate: string }) {
  return runAction(async (tx) => {
    const user = await requirePermission("imports:manage")
    await requireLeadTypeModule("employer")
    const p = parse(followUpInput, input)
    const orgId = requireCurrentOrgId()
    const lead = await lockEmployer(tx, p.id, p.version)
    const day = today()
    const before = lead.nextFollowUpDate
    const next = p.nextDate || null
    if (next && next !== before && next < day)
      throw new BusinessRuleError("The follow-up can't be in the past. Choose today or a later date.")
    if (p.done && !before) throw new BusinessRuleError("This follow-up was already completed. Reload the page to see it.")
    if (!p.done && !p.note && next === before)
      throw new BusinessRuleError(
        before
          ? `The follow-up is already on ${formatDate(before)}. Add a note or change the date.`
          : "Add a note or choose a follow-up date.",
      )
    const [stage] = await tx
      .select({ label: s.stageDefinitions.label, category: s.stageDefinitions.category })
      .from(s.stageDefinitions)
      .where(eq(s.stageDefinitions.id, lead.stageId))
    if (next && (stage?.category === "won" || stage?.category === "lost"))
      throw new BusinessRuleError(`This employer is at “${stage.label}”, so there is nothing to follow up. Change the stage first.`)
    const notes = p.note ? addConversation(lead.notes, { date: day, by: user.name || user.email, text: p.note }) : lead.notes
    if (p.note && notes!.length > NOTES_MAX)
      throw new BusinessRuleError("The notes of this employer are full. Open Edit, shorten the older notes, then add this one again.")
    const updatedAt = nextVersion(lead.updatedAt)
    await tx
      .update(s.leads)
      .set({ nextFollowUpDate: next, notes, ...(p.note ? { lastContactedDate: day } : {}), updatedAt })
      .where(and(eq(s.leads.id, lead.id), eq(s.leads.organisationId, orgId)))
    await audit(
      {
        userId: user.id,
        userEmail: user.email,
        action: p.done ? "lead.follow_up.complete" : "employer.update.manual",
        entity: "lead",
        entityId: lead.id,
        details: p.done
          ? { leadType: "employer", name: lead.name, followUpDate: before, nextFollowUpDate: next, ...(p.note ? { note: p.note } : {}) }
          : { before: { nextFollowUpDate: before }, after: { nextFollowUpDate: next, ...(p.note ? { note: p.note } : {}) } },
      },
      tx,
    )
    revalidateEmployer()
    return { nextFollowUp: next, version: updatedAt.toISOString() }
  })
}

/** Candidates to connect to this employer: the best matches for a vacancy, or whoever is searched for. */
export async function findCandidatesForEmployer(input: { employerLeadId: string; vacancyId: string; search: string }) {
  return runAction(async (tx) => {
    await requirePermission("imports:manage")
    await requireModule("recruitment")
    return candidateChoices(tx, requireCurrentOrgId(), parse(choicesInput, input))
  })
}
