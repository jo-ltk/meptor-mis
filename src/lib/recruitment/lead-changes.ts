import "server-only"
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
import { LEAD_TYPES, type LeadType } from "@/lib/domain"
import { EntryFieldError } from "@/lib/entry-validation"
import { checkLeadDates } from "@/lib/lead-milestones"
import { recordIntermediateStages } from "@/lib/lead-milestones-db"
import { leadPermission } from "@/lib/permissions"
import { requireLeadTypeModule, requirePermission } from "@/lib/session"
import { addConversation, isFinished, LEAD_WORDS, NOTES_MAX, stageQuestion, type Question } from "./lead-view"
import { datesAfterMove, sharesFollowStage } from "./stage-sync"
import { assigneeFor, NOT_IN_TEAM } from "./team"

/** The quick changes staff make all day, with the same rules for candidates, employers and HR service enquiries. */

const token = {
  type: z.enum(LEAD_TYPES),
  id: z.uuid("This record could not be found."),
  version: z.iso.datetime({ message: "This page is out of date. Reload it and try again." }),
}
const note = z.string().trim().max(1000, "Keep the note under 1,000 characters.")
const nextDate = z.union([z.literal(""), z.string().refine(isISODate, "Choose a valid follow-up date.")])
const stageInput = z.object({
  ...token,
  stageId: z.coerce.number({ error: "Choose a stage." }).int().positive("Choose a stage."),
  date: z.string().refine(isISODate, "Enter the date the stage changed."),
  reason: z.string().trim().max(500, "Keep the reason under 500 characters."),
  note: note.default(""),
  /** The next follow-up, planned in the same save. Left out: the planned one stays as it is. */
  nextDate: nextDate.optional(),
  /** The person said yes to stageQuestion. */
  confirmed: z.boolean().default(false),
})
const followUpInput = z.object({
  ...token,
  /** The planned follow-up has taken place. False only plans, moves or adds a note. */
  done: z.boolean(),
  note,
  nextDate,
})
const assigneeInput = z.object({
  ...token,
  /** A name from the team; empty = nobody. */
  assignedTo: z.string().trim().max(180, NOT_IN_TEAM),
})
export type AssigneeInput = z.input<typeof assigneeInput>
export type StageInput = z.input<typeof stageInput>
export type FollowUpInput = z.input<typeof followUpInput>

function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const p = schema.safeParse(input)
  if (!p.success) throw new BusinessRuleError(p.error.issues[0].message)
  return p.data
}

type Hr = typeof s.hrServiceLeads.$inferSelect

/** Refuses a change that has to be confirmed first. The forms ask before they send, so this is for an old page or another caller. */
export function requireConfirmed(question: Question | null, confirmed: boolean) {
  if (!question || confirmed) return
  const message = `Not saved yet. ${question.title} ${question.description} Confirm this change to save it.`
  throw new EntryFieldError(message, { confirmStage: message })
}

/** The record, locked until the save ends, in the version the person was looking at. */
async function lockLead(tx: Tx, p: { type: LeadType; id: string; version: string }) {
  const one = LEAD_WORDS[p.type].one
  const [lead] = await tx
    .select()
    .from(s.leads)
    .where(and(eq(s.leads.id, p.id), eq(s.leads.organisationId, requireCurrentOrgId()), eq(s.leads.leadType, p.type)))
    .for("update")
  if (!lead) throw new BusinessRuleError(`This ${one} could not be found.`)
  if (lead.archivedAt) throw new BusinessRuleError(`This ${one} is archived. An administrator must restore the record first.`)
  if (lead.updatedAt.getTime() !== Date.parse(p.version))
    throw new BusinessRuleError(`Someone else changed this ${one} after you opened the page. Reload to see the changes, then try again.`)
  const [hr] = p.type === "hr_service" ? await tx.select().from(s.hrServiceLeads).where(eq(s.hrServiceLeads.leadId, lead.id)) : ([] as Hr[])
  return { lead, hr, followUp: lead.nextFollowUpDate ?? hr?.followUpDate ?? null }
}

/** Later than the copy it replaces even within the same millisecond, so the page can always tell which one is newer. */
const nextVersion = (before: Date) => new Date(Math.max(Date.now(), before.getTime() + 1))

function withNote(type: LeadType, notes: string | null, text: string, by: string) {
  if (!text) return {}
  const day = today()
  const added = addConversation(notes, { date: day, by, text })
  if (added.length > NOTES_MAX)
    throw new BusinessRuleError(
      `The notes of this ${LEAD_WORDS[type].one} are full. Open Edit, shorten the older notes, then add this one again.`,
    )
  return { notes: added, lastContactedDate: day }
}

function checkFollowUp(next: string | null, before: string | null) {
  if (next && next !== before && next < today())
    throw new BusinessRuleError("The follow-up can't be in the past. Choose today or a later date.")
}

/** An HR service keeps dates and statuses of its own. They follow the stage, so nobody has to fill in the same thing twice. */
const HR_MILESTONE: Record<string, (hr: Hr | undefined, date: string) => Partial<Hr>> = {
  consultation_date: (hr, date) => ({ consultationDate: hr?.consultationDate ?? date, consultationStatus: "Completed" }),
  commercial_discussion_date: (hr, date) => ({ commercialDiscussionDate: hr?.commercialDiscussionDate ?? date }),
  proposal_date: (hr, date) => ({ proposalDate: hr?.proposalDate ?? date, proposalAgreementStatus: "Proposal sent" }),
  agreement_date: (hr, date) => ({ agreementDate: hr?.agreementDate ?? date, proposalAgreementStatus: "Agreement signed" }),
}
async function saveHr(tx: Tx, leadId: string, values: Partial<Hr>) {
  await tx
    .insert(s.hrServiceLeads)
    .values({ organisationId: requireCurrentOrgId(), leadId, ...values })
    .onConflictDoUpdate({ target: s.hrServiceLeads.leadId, set: values })
}

function revalidateLead(type: LeadType) {
  const { path } = LEAD_WORDS[type]
  for (const p of [
    path,
    `${path}/statistics`,
    "/dashboard",
    "/dashboard/weekly",
    "/dashboard/monthly",
    "/dashboard/income",
    "/dashboard/meta-ads",
    "/dashboard/google-ads",
    "/dashboard/follow-ups",
    ...(type === "hr_service" ? [] : ["/dashboard/vacancies"]),
    "/dashboard/reports",
    "/dashboard/admin/audit",
  ])
    revalidatePath(p)
}

/**
 * Moves one record to another stage without the full edit form. Same rules and history as a stage change made there: stages
 * passed through are recorded, a lost candidate has no open CV share, and won or lost clears the follow-up.
 */
export async function saveLeadStage(input: StageInput) {
  return runAction(async (tx) => {
    const p = parse(stageInput, input)
    const user = await requirePermission(leadPermission(p.type, "edit"))
    await requireLeadTypeModule(p.type)
    const orgId = requireCurrentOrgId()
    const { one } = LEAD_WORDS[p.type]
    const { lead, hr, followUp } = await lockLead(tx, p)
    if (lead.stageId === p.stageId) throw new BusinessRuleError(`The ${one} is already at this stage. Choose another one.`)
    const stages = await tx
      .select()
      .from(s.stageDefinitions)
      .where(and(eq(s.stageDefinitions.organisationId, orgId), eq(s.stageDefinitions.leadType, p.type)))
    const stage = stages.find((x) => x.id === p.stageId && x.isActive)
    if (!stage) throw new BusinessRuleError("This stage is no longer available. Reload the page and choose another one.")
    const problem = checkLeadDates(p.type, {}, lead.enquiryDate, today(), [{ label: "Date", value: p.date }])
    if (problem) throw new BusinessRuleError(problem)

    const from = stages.find((x) => x.id === lead.stageId)
    if (from) requireConfirmed(stageQuestion(p.type, lead.name, from, stage), p.confirmed)
    const terminal = isFinished(stage.category)
    const updatedAt = nextVersion(lead.updatedAt)
    const nextFollowUp = terminal ? null : p.nextDate === undefined ? followUp : p.nextDate || null
    checkFollowUp(nextFollowUp, followUp)
    const reason = stage.category === "lost" && p.reason ? p.reason : lead.nonConversionReason
    // The date of a stage that has its own date field (CV shared, proposal…) is filled in, never overwritten.
    const milestoneDates =
      p.type !== "hr_service" && stage.dateField && !lead.milestoneDates[stage.dateField]
        ? { ...lead.milestoneDates, [stage.dateField]: p.date }
        : p.type === "candidate" ? datesAfterMove(lead.milestoneDates, from, stage) : lead.milestoneDates
    await tx
      .update(s.leads)
      .set({
        stageId: stage.id,
        milestoneDates,
        nextFollowUpDate: nextFollowUp,
        nonConversionReason: reason,
        ...withNote(p.type, lead.notes, p.note, user.name || user.email),
        updatedAt,
      })
      .where(and(eq(s.leads.id, lead.id), eq(s.leads.organisationId, orgId)))
    if (p.type === "hr_service")
      await saveHr(tx, lead.id, {
        ...HR_MILESTONE[stage.dateField ?? ""]?.(hr, p.date),
        followUpDate: nextFollowUp,
        ...(terminal ? { followUpStatus: "Completed" } : nextFollowUp ? { followUpStatus: "Pending" } : {}),
        conversionStatus: stage.category === "won" ? "Converted" : stage.category === "lost" ? "Not Converted" : "Pending",
      })
    if (p.type === "candidate") await sharesFollowStage(tx, orgId, user, lead, lead.stageId, stage.id)
    if (from?.rank != null && stage.rank != null && stage.rank > from.rank)
      await recordIntermediateStages(tx, lead.id, p.type, from.rank, stage.rank, "observed", p.date, lead.enquiryDate)
    await tx
      .insert(s.leadStageEvents)
      .values({ organisationId: orgId, leadId: lead.id, stageId: stage.id, eventSource: "confirmed", eventDate: p.date })
      .onConflictDoNothing()
    await audit(
      {
        userId: user.id,
        userEmail: user.email,
        action: `${p.type}.update.manual`,
        entity: "lead",
        entityId: lead.id,
        details: {
          before: { stageId: lead.stageId, nextFollowUpDate: followUp, nonConversionReason: lead.nonConversionReason },
          after: {
            stageId: stage.id,
            nextFollowUpDate: nextFollowUp,
            nonConversionReason: reason,
            stageDate: p.date,
            ...(p.note ? { note: p.note } : {}),
          },
        },
      },
      tx,
    )
    revalidateLead(p.type)
    return { stageId: stage.id, stage: stage.label, stageCategory: stage.category, nextFollowUp, version: updatedAt.toISOString() }
  })
}

/**
 * One save for "I spoke to them": what was said (kept as a dated line in the notes) and when to follow up next. `done` completes
 * the planned follow-up, exactly like Complete on the Follow-ups page.
 */
export async function saveLeadFollowUp(input: FollowUpInput) {
  return runAction(async (tx) => {
    const p = parse(followUpInput, input)
    const user = await requirePermission(leadPermission(p.type, "edit"))
    await requireLeadTypeModule(p.type)
    const orgId = requireCurrentOrgId()
    const { lead, followUp: before } = await lockLead(tx, p)
    const next = p.nextDate || null
    checkFollowUp(next, before)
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
    if (next && isFinished(stage?.category))
      throw new BusinessRuleError(
        `This ${LEAD_WORDS[p.type].one} is at “${stage.label}”, so there is nothing to follow up. Change the stage first.`,
      )
    const updatedAt = nextVersion(lead.updatedAt)
    await tx
      .update(s.leads)
      .set({ nextFollowUpDate: next, ...withNote(p.type, lead.notes, p.note, user.name || user.email), updatedAt })
      .where(and(eq(s.leads.id, lead.id), eq(s.leads.organisationId, orgId)))
    // Only a note leaves the follow-up, and so its status, as it was.
    if (p.type === "hr_service" && (p.done || next !== before))
      await saveHr(tx, lead.id, { followUpDate: next, followUpStatus: next ? "Pending" : "Completed" })
    const change = { nextFollowUpDate: next, ...(p.note ? { note: p.note } : {}) }
    await audit(
      {
        userId: user.id,
        userEmail: user.email,
        action: p.done ? "lead.follow_up.complete" : `${p.type}.update.manual`,
        entity: "lead",
        entityId: lead.id,
        details: p.done
          ? { leadType: p.type, name: lead.name, followUpDate: before, ...change }
          : { before: { nextFollowUpDate: before }, after: change },
      },
      tx,
    )
    revalidateLead(p.type)
    return { nextFollowUp: next, version: updatedAt.toISOString() }
  })
}

/** Gives a record to someone in the team, or to nobody, from its row in the list. */
export async function saveLeadAssignee(input: AssigneeInput) {
  return runAction(async (tx) => {
    const p = parse(assigneeInput, input)
    const user = await requirePermission(leadPermission(p.type, "edit"))
    await requireLeadTypeModule(p.type)
    const orgId = requireCurrentOrgId()
    const { lead } = await lockLead(tx, p)
    const assignedTo = await assigneeFor(tx, orgId, p.assignedTo, lead.assignedTo)
    if (assignedTo === undefined) throw new BusinessRuleError(NOT_IN_TEAM)
    if (assignedTo === lead.assignedTo) return { assignedTo, version: lead.updatedAt.toISOString() }
    const updatedAt = nextVersion(lead.updatedAt)
    await tx
      .update(s.leads)
      .set({ assignedTo, updatedAt })
      .where(and(eq(s.leads.id, lead.id), eq(s.leads.organisationId, orgId)))
    await audit(
      {
        userId: user.id,
        userEmail: user.email,
        action: `${p.type}.update.manual`,
        entity: "lead",
        entityId: lead.id,
        details: { before: { assignedTo: lead.assignedTo }, after: { assignedTo } },
      },
      tx,
    )
    revalidateLead(p.type)
    return { assignedTo, version: updatedAt.toISOString() }
  })
}
