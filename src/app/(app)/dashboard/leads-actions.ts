"use server"

import { and, asc, desc, eq, isNotNull, isNull, ne, or, sql } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { z } from "zod"
import { getDb } from "@/db"
import * as s from "@/db/schema"
import { runAction } from "@/lib/api"
import { can, leadPermission } from "@/lib/permissions"
import { PermissionError, requireLeadTypeModule, requirePermission } from "@/lib/session"
import { audit } from "@/lib/audit"
import { isISODate, today } from "@/lib/dates"
import { contactLockKeys, duplicateContactCondition, emailKey, lockContacts, phoneKey, phoneProblem } from "@/lib/contact-keys"
import { positionsProblem } from "@/lib/entry-rules"
import { EntryFieldError, fieldsFromZod, optionalEmail } from "@/lib/entry-validation"
import { entryTimer } from "@/lib/entry-timing"
import { getCurrentOrgId } from "@/db/rls"
import { finishKeysetPage, keysetPredicate, parseDirCursor, queryDescending } from "@/lib/pagination"
import { withActiveOrganisationContext } from "@/lib/organisation-context"
import { BusinessRuleError } from "@/lib/business-development/rules"
import { HR_CONSULTATION_STATUSES, HR_CONVERSION_STATUSES, HR_FOLLOW_UP_STATUSES, HR_PROPOSAL_AGREEMENT_STATUSES } from "@/lib/domain"
import { checkLeadDates, readLeadDates } from "@/lib/lead-milestones"
import { recordIntermediateStages, recordMilestoneEvents, stageForMilestones } from "@/lib/lead-milestones-db"
import { dedupeStageEvents } from "@/lib/stage-history"
import { vacanciesReady } from "@/db/schema-requirements"
import { closePendingSubmissions, closeVacanciesOfEmployer, reopenVacanciesOfEmployer } from "@/lib/recruitment/service"
import { datesAfterMove, sharesFollowStage } from "@/lib/recruitment/stage-sync"
import { assigneeFor, NOT_IN_TEAM } from "@/lib/recruitment/team"
import { inTurn } from "@/lib/in-turn"
import { industryOf, withIndustry } from "@/lib/recruitment/employer-view"
import { requireConfirmed } from "@/lib/recruitment/lead-changes"
import { stageQuestion } from "@/lib/recruitment/lead-view"

/** Milestone dates already recorded on a lead, keyed by the stage date field (candidate / employer: JSON; HR service: columns). */
function recordedDates(
  type: "candidate" | "employer" | "hr_service",
  milestoneDates: Record<string, string> | null,
  hr: typeof s.hrServiceLeads.$inferSelect | null | undefined,
): Record<string, string | null> {
  if (type !== "hr_service") return { ...(milestoneDates ?? {}) }
  return {
    consultation_date: hr?.consultationDate ?? null,
    commercial_discussion_date: hr?.commercialDiscussionDate ?? null,
    proposal_date: hr?.proposalDate ?? null,
    agreement_date: hr?.agreementDate ?? null,
  }
}

/** A structured status must come from its vocabulary; a legacy value already on the record may stay as it is. */
function checkStatus(label: string, value: string, allowed: readonly string[], current: string | null | undefined) {
  if (value && !allowed.includes(value) && value !== (current ?? ""))
    throw new BusinessRuleError(`${label} must be one of: ${allowed.join(", ")}.`)
}

/** Lead details + stage history (for the side sheet on the lead pages). */
export async function getLeadDetail(id: string) {
  return runAction(async () => {
    const user = await requirePermission("leads:view")
    return withActiveOrganisationContext(user.id, user.activeOrganisationId, async () => {
      const parsedId = z.uuid().safeParse(String(id ?? ""))
      if (!parsedId.success) throw new BusinessRuleError("This recruitment record could not be found.")
      const leadId = parsedId.data
      const db = getDb()
      const [lead] = await db.select().from(s.leads).where(eq(s.leads.id, leadId))
      if (!lead) throw new BusinessRuleError("This recruitment record could not be found.")
      if (!can(user.role, leadPermission(lead.leadType, "view"))) throw new PermissionError()
      await requireLeadTypeModule(lead.leadType)
      // Independent reads in parallel: opening a record was 6 sequential round trips.
      const [[stage], [hr], stages, sources, events, snaps] = await inTurn(
        () => db.select({ label: s.stageDefinitions.label, category: s.stageDefinitions.category }).from(s.stageDefinitions).where(eq(s.stageDefinitions.id, lead.stageId)),
        () => db.select().from(s.hrServiceLeads).where(eq(s.hrServiceLeads.leadId, leadId)),
        () => db
          .select({
            id: s.stageDefinitions.id,
            label: s.stageDefinitions.label,
            category: s.stageDefinitions.category,
            rank: s.stageDefinitions.rank,
            dateField: s.stageDefinitions.dateField,
          })
          .from(s.stageDefinitions)
          .where(and(eq(s.stageDefinitions.leadType, lead.leadType), eq(s.stageDefinitions.isActive, true)))
          .orderBy(asc(s.stageDefinitions.sortOrder)),
        () => db
          .select({ id: s.leadSources.id, name: s.leadSources.name, platform: s.leadSources.platform })
          .from(s.leadSources)
          .where(eq(s.leadSources.isActive, true))
          .orderBy(asc(s.leadSources.sortOrder)),
        () => db
          .select({
            date: s.leadStageEvents.eventDate,
            from: s.leadStageEvents.observedFrom,
            source: s.leadStageEvents.eventSource,
            imported: sql<boolean>`${s.leadStageEvents.batchId} IS NOT NULL`,
            stage: s.stageDefinitions.label,
            rank: s.stageDefinitions.rank,
            sortOrder: s.stageDefinitions.sortOrder,
          })
          .from(s.leadStageEvents)
          .innerJoin(s.stageDefinitions, eq(s.stageDefinitions.id, s.leadStageEvents.stageId))
          .where(eq(s.leadStageEvents.leadId, leadId))
          .orderBy(asc(s.leadStageEvents.eventDate), asc(s.stageDefinitions.rank), asc(s.stageDefinitions.sortOrder), asc(s.leadStageEvents.id)),
        () => db
          .select({ asOf: s.leadSnapshots.asOf, stage: s.stageDefinitions.label })
          .from(s.leadSnapshots)
          .innerJoin(s.stageDefinitions, eq(s.stageDefinitions.id, s.leadSnapshots.stageId))
          .where(eq(s.leadSnapshots.leadId, leadId))
          .orderBy(asc(s.leadSnapshots.asOf)),
      )
      const [inVacancies] =
        lead.leadType === "employer" && (await vacanciesReady(db))
          ? await db.select({ n: sql<number | null>`sum(${s.vacancies.positions})::int` }).from(s.vacancies).where(eq(s.vacancies.employerLeadId, leadId))
          : []
      const vacancyPositions = inVacancies?.n ?? null
      return {
        lead: {
          id: lead.id,
          leadType: lead.leadType,
          /** How the record came to exist (stage-history.ts). */
          origin: { imported: lead.createdBatchId !== null, at: lead.createdAt.toISOString() },
          externalId: lead.externalId,
          name: lead.name,
          enquiryDate: lead.enquiryDate,
          stage: stage?.label ?? null,
          stageCategory: stage?.category ?? "open",
          stageId: lead.stageId,
          sourceId: lead.sourceId,
          contactPerson: lead.contactPerson,
          phone: lead.phone,
          email: lead.email,
          location: lead.location,
          assignedTo: lead.assignedTo,
          /** The one date the Follow-ups page uses (reporting/load.ts). */
          nextFollowUp: stage?.category === "won" || stage?.category === "lost" ? null : (lead.nextFollowUpDate ?? hr?.followUpDate ?? null),
          jobRole: lead.jobRole,
          positionsRequired: lead.positionsRequired,
          /** Positions of all their vacancies together (positionsNeeded); null without any. */
          vacancyPositions,
          paymentModel: lead.paymentModel,
          feeDiscussion: lead.feeDiscussion,
          recruitmentStatus: lead.recruitmentStatus,
          placementStatus: lead.placementStatus,
          /** Milestone dates by stage date field (cv_shared_date, proposal_date, consultation_date …). */
          dates: recordedDates(lead.leadType as "candidate" | "employer" | "hr_service", lead.milestoneDates, hr),
          nonConversionReason: lead.nonConversionReason,
          notes: lead.notes,
          milestoneDates: lead.milestoneDates,
          extra: lead.extra,
          hr: hr ?? null,
          archived: lead.archivedAt !== null,
          archivedAt: lead.archivedAt ? lead.archivedAt.toISOString() : null,
          archiveReason: lead.archiveReason,
          /** Optimistic-locking token: echoed back by the edit form; a save is refused if the record changed since. */
          version: lead.updatedAt.toISOString(),
        },
        stages,
        sources,
        events: dedupeStageEvents(events),
        snapshots: snaps,
      }
    })
  })
}

const editLeadSchema = z.object({
  id: z.uuid(),
  leadType: z.enum(["candidate", "employer", "hr_service"]),
  name: z.string().trim().min(1).max(180),
  enquiryDate: z.string().refine(isISODate),
  sourceId: z.coerce.number().int().positive(),
  stageId: z.coerce.number().int().positive(),
  contactPerson: z.string().trim().max(180),
  // Checked against the stored number below: a legacy/imported number that is unchanged stays editable.
  phone: z.string().trim().max(80),
  email: optionalEmail,
  location: z.string().trim().max(180),
  notes: z.string().trim().max(4000),
  jobRole: z.string().trim().max(180),
  positionsRequired: z
    .string()
    .trim()
    .max(9)
    .superRefine((v, ctx) => {
      const message = positionsProblem(v)
      if (message) ctx.addIssue({ code: "custom", message })
    }),
  paymentModel: z.string().trim().max(100),
  feeDiscussion: z.string().trim().max(1000),
  nonConversionReason: z.string().trim().max(500),
  serviceType: z.string().trim().max(180),
  conversionStatus: z.string().trim().max(100),
  followUpDate: z.union([z.literal(""), z.string().refine(isISODate)]),
  assignedTo: z.string().trim().max(180),
  recruitmentStatus: z.string().trim().max(200),
  placementStatus: z.string().trim().max(200),
  consultationStatus: z.string().trim().max(100),
  commercialDetails: z.string().trim().max(2000),
  proposalAgreementStatus: z.string().trim().max(100),
  followUpStatus: z.string().trim().max(100),
  industry: z.string().trim().max(120),
  stageDate: z.union([z.literal(""), z.string().refine(isISODate)]),
  version: z.iso.datetime({ message: "This form is out of date. Reload the record and make your change again." }),
})

/** Full manual recruitment record update; history is kept in the append-only audit log. */
export async function updateRecruitmentLead(form: FormData) {
  const timer = entryTimer("lead-edit")
  return runAction(async () => {
    const user = await requirePermission(leadPermission(String(form.get("leadType") ?? ""), "edit"))
    return withActiveOrganisationContext(user.id, user.activeOrganisationId, async () => {
      const keys = [
        "id",
        "leadType",
        "name",
        "enquiryDate",
        "sourceId",
        "stageId",
        "contactPerson",
        "phone",
        "email",
        "location",
        "notes",
        "jobRole",
        "positionsRequired",
        "paymentModel",
        "feeDiscussion",
        "nonConversionReason",
        "serviceType",
        "conversionStatus",
        "followUpDate",
        "assignedTo",
        "recruitmentStatus",
        "placementStatus",
        "consultationStatus",
        "commercialDetails",
        "proposalAgreementStatus",
        "followUpStatus",
        "industry",
        "stageDate",
        "version",
      ] as const
      const parsed = editLeadSchema.safeParse(Object.fromEntries(keys.map((k) => [k, String(form.get(k) ?? "")])))
      if (!parsed.success) throw new EntryFieldError("Some fields need attention.", fieldsFromZod(parsed.error))
      const p = parsed.data
      await requireLeadTypeModule(p.leadType)
      const db = getDb()
      // Row lock until commit: a concurrent save of the same record waits here, then sees the new version and is refused.
      const orgId = getCurrentOrgId()!
      const [lead] = await db
        .select()
        .from(s.leads)
        .where(and(eq(s.leads.id, p.id), eq(s.leads.leadType, p.leadType), eq(s.leads.organisationId, orgId)))
        .for("update")
      if (!lead) throw new BusinessRuleError("This recruitment record could not be found.")
      if (lead.updatedAt.getTime() !== Date.parse(p.version))
        throw new BusinessRuleError(
          "Someone else changed this record after you opened it. Close it, open it again to see their changes, then make your edit again.",
        )
      if (lead.archivedAt) throw new BusinessRuleError("This record is archived. An administrator must restore it before it can be edited.")
      // Phone rules apply to a number being entered or changed; an unchanged stored number (for example from an older import)
      // must not block editing the rest of the record.
      const phoneMessage = p.phone !== (lead.phone ?? "").trim() ? phoneProblem(p.phone) : null
      if (phoneMessage) throw new EntryFieldError("Some fields need attention.", { phone: phoneMessage })
      const assignedTo = await assigneeFor(db, orgId, p.assignedTo, lead.assignedTo)
      if (assignedTo === undefined) throw new EntryFieldError("Some fields need attention.", { assignedTo: NOT_IN_TEAM })
      // Independent validation reads in parallel (was 3 sequential round trips on every save).
      const [[chosenStage], [source], [hrBefore], [oldStage]] = await inTurn(
        () => db
          .select()
          .from(s.stageDefinitions)
          .where(
            and(
              eq(s.stageDefinitions.id, p.stageId),
              eq(s.stageDefinitions.leadType, p.leadType),
              eq(s.stageDefinitions.isActive, true),
              eq(s.stageDefinitions.organisationId, orgId),
            ),
          ),
        () => db
          .select()
          .from(s.leadSources)
          .where(and(eq(s.leadSources.id, p.sourceId), eq(s.leadSources.isActive, true), eq(s.leadSources.organisationId, orgId))),
        () => p.leadType === "hr_service" ? db.select().from(s.hrServiceLeads).where(eq(s.hrServiceLeads.leadId, p.id)) : Promise.resolve([]),
        () => db
          .select({
            id: s.stageDefinitions.id,
            label: s.stageDefinitions.label,
            category: s.stageDefinitions.category,
            rank: s.stageDefinitions.rank,
            dateField: s.stageDefinitions.dateField,
          })
          .from(s.stageDefinitions)
          .where(eq(s.stageDefinitions.id, lead.stageId)),
      )
      if (!chosenStage || !source) throw new BusinessRuleError("Choose an active source and stage for this record type.")
      let stage = chosenStage
      // The form pre-fills the dates already on the record. Only dates the user actually changed are validated and recorded, so
      // an older or imported record with an unusual date can still be edited for something else.
      const recorded = recordedDates(p.leadType, lead.milestoneDates, hrBefore)
      const dates = Object.fromEntries(
        Object.entries(readLeadDates(p.leadType, (k) => String(form.get(k) ?? ""))).filter(([k, v]) => recorded[k] !== v),
      )
      const dateProblem = checkLeadDates(p.leadType, dates, p.enquiryDate, today(), [{ label: "Stage change date", value: p.stageDate }])
      if (dateProblem) throw new BusinessRuleError(dateProblem)
      stage = await stageForMilestones(db, orgId, p.leadType, stage, dates)
      // After the dates: a joining date moves the record to Joined as well.
      if (oldStage) requireConfirmed(stageQuestion(p.leadType, lead.name, oldStage, stage), form.get("confirmStage") === "yes")
      if (p.leadType === "hr_service") {
        checkStatus("Consultation status", p.consultationStatus, HR_CONSULTATION_STATUSES, hrBefore?.consultationStatus)
        checkStatus(
          "Proposal / agreement status",
          p.proposalAgreementStatus,
          HR_PROPOSAL_AGREEMENT_STATUSES,
          hrBefore?.proposalAgreementStatus,
        )
        checkStatus("Follow-up status", p.followUpStatus, HR_FOLLOW_UP_STATUSES, hrBefore?.followUpStatus)
        checkStatus("Conversion status", p.conversionStatus, HR_CONVERSION_STATUSES, hrBefore?.conversionStatus)
      }
      // Duplicate gate only when the phone or e-mail is being changed: records knowingly saved as duplicates (confirmed on
      // entry, or imported) must stay editable, e.g. to move their stage.
      const phone = phoneKey(p.phone),
        email = emailKey(p.email)
      const newPhone = phone && phone !== phoneKey(lead.phone) ? phone : null
      const newEmail = email && email !== emailKey(lead.email) ? email : null
      if (newPhone || newEmail) {
        await lockContacts(db, contactLockKeys(p.leadType, newPhone, newEmail))
        const dup = await db
          .select({ id: s.leads.id, name: s.leads.name })
          .from(s.leads)
          .where(
            and(
              eq(s.leads.organisationId, orgId),
              eq(s.leads.leadType, p.leadType),
              ne(s.leads.id, p.id),
              isNull(s.leads.archivedAt),
              duplicateContactCondition({ phone: s.leads.phone, email: s.leads.email }, newPhone, newEmail),
            ),
          )
          .limit(1)
        if (dup.length)
          throw new BusinessRuleError(
            `Duplicate ${p.leadType} record detected (${dup[0].name}): another record already has this phone number or email.`,
          )
      }
      const before = {
        name: lead.name,
        enquiryDate: lead.enquiryDate,
        sourceId: lead.sourceId,
        stageId: lead.stageId,
        phone: lead.phone,
        email: lead.email,
        location: lead.location,
        notes: lead.notes,
        ...(p.leadType === "employer" ? { industry: industryOf(lead.extra) } : {}),
        jobRole: lead.jobRole,
        positionsRequired: lead.positionsRequired,
        paymentModel: lead.paymentModel,
        feeDiscussion: lead.feeDiscussion,
        nonConversionReason: lead.nonConversionReason,
        assignedTo: lead.assignedTo,
        nextFollowUpDate: lead.nextFollowUpDate,
        recruitmentStatus: lead.recruitmentStatus,
        placementStatus: lead.placementStatus,
        dates: recordedDates(p.leadType, lead.milestoneDates, hrBefore),
        hr: hrBefore
          ? {
              serviceType: hrBefore.serviceType,
              consultationStatus: hrBefore.consultationStatus,
              commercialDetails: hrBefore.commercialDetails,
              proposalAgreementStatus: hrBefore.proposalAgreementStatus,
              followUpStatus: hrBefore.followUpStatus,
              conversionStatus: hrBefore.conversionStatus,
              followUpDate: hrBefore.followUpDate,
            }
          : null,
      }
      // A won/lost record has nothing to follow up: moving to Rejected/Joined/etc. clears the
      // next follow-up instead of leaving it on the record and in due lists.
      const terminal = stage.category === "won" || stage.category === "lost"
      await db.transaction(async (tx) => {
        await tx
          .update(s.leads)
          .set({
            name: p.name,
            enquiryDate: p.enquiryDate,
            sourceRaw: source.name,
            sourceId: source.id,
            platform: source.platform,
            stageId: stage.id,
            contactPerson: p.contactPerson || null,
            phone: p.phone || null,
            email: p.email || null,
            location: p.location || null,
            notes: p.notes || null,
            jobRole: p.leadType === "candidate" ? p.jobRole || null : lead.jobRole,
            positionsRequired:
              p.leadType === "employer" ? (p.positionsRequired ? Number(p.positionsRequired) : null) : lead.positionsRequired,
            paymentModel: p.leadType === "employer" ? p.paymentModel || null : lead.paymentModel,
            feeDiscussion: p.leadType === "employer" ? p.feeDiscussion || null : lead.feeDiscussion,
            assignedTo,
            // A caller without the field leaves the date alone; a terminal stage clears it.
            ...(terminal ? { nextFollowUpDate: null } : form.has("followUpDate") ? { nextFollowUpDate: p.followUpDate || null } : {}),
            recruitmentStatus: p.leadType === "employer" ? p.recruitmentStatus || null : lead.recruitmentStatus,
            placementStatus: p.leadType === "employer" ? p.placementStatus || null : lead.placementStatus,
            // A blank date field never clears a date that is already recorded; a typed date replaces it (and is audited).
            milestoneDates:
              p.leadType === "hr_service"
                ? lead.milestoneDates
                : { ...(p.leadType === "candidate" ? datesAfterMove(lead.milestoneDates, oldStage, stage) : lead.milestoneDates), ...dates },
            nonConversionReason: p.nonConversionReason || null,
            // Only the employer form has the field; any other caller leaves what is recorded.
            ...(p.leadType === "employer" && form.has("industry") ? { extra: withIndustry(lead.extra, p.industry) } : {}),
            updatedAt: new Date(),
          })
          .where(eq(s.leads.id, p.id))
        if (p.leadType === "hr_service") {
          const hrValues = {
            serviceType: p.serviceType || null,
            conversionStatus: p.conversionStatus || null,
            followUpDate: terminal ? null : p.followUpDate || null,
            consultationStatus: p.consultationStatus || null,
            commercialDetails: p.commercialDetails || null,
            proposalAgreementStatus: p.proposalAgreementStatus || null,
            followUpStatus: terminal ? "Completed" : p.followUpStatus || null,
            ...(dates.consultation_date ? { consultationDate: dates.consultation_date } : {}),
            ...(dates.commercial_discussion_date ? { commercialDiscussionDate: dates.commercial_discussion_date } : {}),
            ...(dates.proposal_date ? { proposalDate: dates.proposal_date } : {}),
            ...(dates.agreement_date ? { agreementDate: dates.agreement_date } : {}),
          }
          await tx
            .insert(s.hrServiceLeads)
            .values({ organisationId: getCurrentOrgId()!, leadId: p.id, ...hrValues })
            .onConflictDoUpdate({ target: s.hrServiceLeads.leadId, set: hrValues })
        }
        // Their jobs follow the stage, or the save is refused with where to make the change.
        if (p.leadType === "candidate") await sharesFollowStage(tx, orgId, user, lead, lead.stageId, stage.id)
        const touched = await recordMilestoneEvents(tx, p.id, p.leadType, recordedDates(p.leadType, lead.milestoneDates, hrBefore), dates)
        // Forward jump: the stages passed through (e.g. Contacted) belong in the history too.
        if (lead.stageId !== stage.id && oldStage?.rank != null && stage.rank != null && stage.rank > oldStage.rank)
          await recordIntermediateStages(tx, p.id, p.leadType, oldStage.rank, stage.rank, "observed", p.stageDate || today(), lead.enquiryDate)
        if (lead.stageId !== stage.id && !touched.has(stage.id))
          await tx
            .insert(s.leadStageEvents)
            .values({
              organisationId: getCurrentOrgId()!,
              leadId: p.id,
              stageId: stage.id,
              eventSource: "confirmed",
              eventDate: p.stageDate || today(),
            })
            .onConflictDoNothing()
        await audit(
          {
            userId: user.id,
            userEmail: user.email,
            action: `${p.leadType}.update.manual`,
            entity: "lead",
            entityId: p.id,
            details: { before, after: { ...p, version: undefined } },
          },
          tx,
        )
      })
      // Narrow invalidation: only this record type's list (the page staff are on) plus derived reports.
      // Revalidating every list made each save re-render more than it changed.
      revalidatePath(
        p.leadType === "candidate"
          ? "/dashboard/candidates"
          : p.leadType === "employer"
            ? "/dashboard/employers"
            : "/dashboard/hr-services",
      )
      revalidatePath("/dashboard")
      revalidatePath("/dashboard/weekly")
      revalidatePath("/dashboard/monthly")
      revalidatePath("/dashboard/income")
      revalidatePath("/dashboard/meta-ads")
      revalidatePath("/dashboard/google-ads")
      revalidatePath("/dashboard/follow-ups")
      revalidatePath("/dashboard/reports")
      revalidatePath("/dashboard/admin/archived")
      // The edit writes an audit row: the audit page must not serve its pre-edit count/rows from cache.
      revalidatePath("/dashboard/admin/audit")
      if (p.leadType !== "hr_service") revalidatePath("/dashboard/vacancies")
      timer.done("saved")
      return true
    })
  })
}

const archiveSchema = z.object({
  id: z.uuid("This recruitment record could not be found."),
  reason: z
    .string()
    .trim()
    .min(3, "Give a reason for archiving (at least 3 characters).")
    .max(500, "Keep the reason under 500 characters."),
})

/**
 * Soft delete: Admin only. The record keeps its row, stage history and audit trail; it leaves reports, lists and exports.
 * The database (0014 trigger) independently refuses archive changes from any other verified role.
 */
export async function archiveLead(input: { id: string; reason: string }) {
  return runAction(async () => {
    const user = await requirePermission("records:archive")
    const parsed = archiveSchema.safeParse({ id: String(input?.id ?? ""), reason: String(input?.reason ?? "") })
    if (!parsed.success) throw new BusinessRuleError(parsed.error.issues[0]?.message ?? "Check the archive details.")
    const db = getDb()
    const [lead] = await db
      .select({ id: s.leads.id, name: s.leads.name, leadType: s.leads.leadType, archivedAt: s.leads.archivedAt })
      .from(s.leads)
      .where(eq(s.leads.id, parsed.data.id))
      .for("update")
    if (!lead) throw new BusinessRuleError("This recruitment record could not be found.")
    await requireLeadTypeModule(lead.leadType)
    if (lead.archivedAt) throw new BusinessRuleError("This record is already archived.")
    await db
      .update(s.leads)
      .set({ archivedAt: new Date(), archivedBy: user.id, archiveReason: parsed.data.reason, updatedAt: new Date() })
      .where(eq(s.leads.id, lead.id))
    // Cascade in the same transaction: an archived employer's open vacancies are closed (audited), so none is left
    // orphaned as "open" on the Vacancies page, in suggestions or in the open-positions count.
    await closePendingSubmissions(db, getCurrentOrgId()!, lead.id, lead.leadType, "withdrawn")
    const closedVacancyIds =
      lead.leadType === "employer"
        ? await closeVacanciesOfEmployer(db, getCurrentOrgId()!, user, lead.id, parsed.data.reason)
        : []
    await audit(
      {
        userId: user.id,
        userEmail: user.email,
        action: "lead.archive",
        entity: "lead",
        entityId: lead.id,
        details: {
          leadType: lead.leadType,
          name: lead.name,
          reason: parsed.data.reason,
          ...(lead.leadType === "employer" ? { closedVacancyIds } : {}),
        },
      },
      db,
    )
    revalidateLeadPages()
    return true
  })
}

/**
 * Admin only: deletes a record for good, an archived one or, when asked from the list, one still in use. Its HR details, stage history, snapshots, vacancies and candidate
 * submissions go with it (FK cascade); income entries and import rows stay and only lose the link. The audit row keeps
 * what was removed.
 */
export async function deleteArchivedLead(input: { id: string; notArchived?: boolean }) {
  return runAction(async () => {
    const user = await requirePermission("records:archive")
    const id = z.uuid("This recruitment record could not be found.").safeParse(String(input?.id ?? ""))
    if (!id.success) throw new BusinessRuleError("This recruitment record could not be found.")
    const db = getDb()
    const [lead] = await db.select().from(s.leads).where(eq(s.leads.id, id.data)).for("update")
    if (!lead) throw new BusinessRuleError("This recruitment record could not be found.")
    await requireLeadTypeModule(lead.leadType)
    if (!lead.archivedAt && input.notArchived !== true) throw new BusinessRuleError("Only archived records can be permanently deleted. Archive it first.")
    const count = sql<number>`count(*)::int`
    const [vacancies] = await db.select({ n: count }).from(s.vacancies).where(eq(s.vacancies.employerLeadId, lead.id))
    const [submissions] = await db
      .select({ n: count })
      .from(s.candidateSubmissions)
      .where(or(eq(s.candidateSubmissions.candidateLeadId, lead.id), eq(s.candidateSubmissions.employerLeadId, lead.id)))
    const [incomeLinks] = await db.select({ n: count }).from(s.incomeEntries).where(eq(s.incomeEntries.relatedLeadId, lead.id))
    const deleted = await db.delete(s.leads).where(eq(s.leads.id, lead.id)).returning({ id: s.leads.id })
    if (deleted.length !== 1) throw new BusinessRuleError("This record could not be deleted.")
    await audit(
      {
        userId: user.id,
        userEmail: user.email,
        action: "lead.delete_permanent",
        entity: "lead",
        entityId: lead.id,
        details: {
          leadType: lead.leadType,
          name: lead.name,
          externalId: lead.externalId,
          archiveReason: lead.archiveReason,
          deletedVacancies: vacancies.n,
          deletedSubmissions: submissions.n,
          unlinkedIncomeEntries: incomeLinks.n,
        },
      },
      db,
    )
    revalidateLeadPages()
    return true
  })
}

/** Admin only: brings an archived record back into reports and lists. */
export async function restoreLead(input: { id: string }) {
  return runAction(async () => {
    const user = await requirePermission("records:archive")
    const id = z.uuid("This recruitment record could not be found.").safeParse(String(input?.id ?? ""))
    if (!id.success) throw new BusinessRuleError("This recruitment record could not be found.")
    const db = getDb()
    const [lead] = await db
      .select({
        id: s.leads.id,
        name: s.leads.name,
        leadType: s.leads.leadType,
        archivedAt: s.leads.archivedAt,
        archiveReason: s.leads.archiveReason,
      })
      .from(s.leads)
      .where(eq(s.leads.id, id.data))
      .for("update")
    if (!lead) throw new BusinessRuleError("This recruitment record could not be found.")
    await requireLeadTypeModule(lead.leadType)
    if (!lead.archivedAt) throw new BusinessRuleError("This record is not archived.")
    await db
      .update(s.leads)
      .set({ archivedAt: null, archivedBy: null, archiveReason: null, updatedAt: new Date() })
      .where(eq(s.leads.id, lead.id))
    // Coherent restore: reopen exactly the vacancies this employer's archive closed (recorded on its archive audit row);
    // vacancies staff had closed before the archive stay closed.
    let reopenedVacancyIds: string[] = []
    if (lead.leadType === "employer") {
      const [archived] = await db
        .select({ details: s.auditLogs.details })
        .from(s.auditLogs)
        .where(and(eq(s.auditLogs.action, "lead.archive"), eq(s.auditLogs.entity, "lead"), eq(s.auditLogs.entityId, lead.id)))
        .orderBy(desc(s.auditLogs.createdAt), desc(s.auditLogs.id))
        .limit(1)
      const ids = archived?.details?.closedVacancyIds
      if (Array.isArray(ids))
        reopenedVacancyIds = await reopenVacanciesOfEmployer(
          db,
          getCurrentOrgId()!,
          user,
          lead.id,
          ids.filter((x): x is string => typeof x === "string"),
        )
    }
    await audit(
      {
        userId: user.id,
        userEmail: user.email,
        action: "lead.restore",
        entity: "lead",
        entityId: lead.id,
        details: {
          leadType: lead.leadType,
          name: lead.name,
          archivedAt: lead.archivedAt.toISOString(),
          previousReason: lead.archiveReason,
          ...(lead.leadType === "employer" ? { reopenedVacancyIds } : {}),
        },
      },
      db,
    )
    revalidateLeadPages()
    return true
  })
}

const ARCHIVED_PAGE_SIZE = 50

/** Admin only: archived recruitment records, newest first, keyset-paged on (archived at, id), with how many there are on all pages. */
export async function listArchivedLeads(cursor?: string | null) {
  return runAction(async () => {
    await requirePermission("records:archive")
    const { dir, cursor: cur } = parseDirCursor(cursor)
    const back = queryDescending(true, dir)
    const rows = await getDb()
      .select({
        id: s.leads.id,
        leadType: s.leads.leadType,
        name: s.leads.name,
        externalId: s.leads.externalId,
        enquiryDate: s.leads.enquiryDate,
        stage: s.stageDefinitions.label,
        archivedAt: s.leads.archivedAt,
        archiveReason: s.leads.archiveReason,
        archivedBy: s.user.name,
        ck: sql<string>`${s.leads.archivedAt}::text`,
      })
      .from(s.leads)
      .innerJoin(s.stageDefinitions, eq(s.stageDefinitions.id, s.leads.stageId))
      .leftJoin(s.user, eq(s.user.id, s.leads.archivedBy))
      .where(and(isNotNull(s.leads.archivedAt), keysetPredicate(s.leads.archivedAt, s.leads.id, cur, dir, true, "timestamptz")))
      .orderBy(back ? desc(s.leads.archivedAt) : asc(s.leads.archivedAt), back ? desc(s.leads.id) : asc(s.leads.id))
      .limit(ARCHIVED_PAGE_SIZE + 1)
    const page = finishKeysetPage(
      rows,
      ARCHIVED_PAGE_SIZE,
      dir,
      !!cur,
      (r) => r.ck,
      (r) => r.id,
    )
    const everyPage = !cur && !page.nextCursor
    const [all] = everyPage
      ? [{ n: page.rows.length }]
      : await getDb().select({ n: sql<number>`count(*)::int` }).from(s.leads).where(isNotNull(s.leads.archivedAt))
    return {
      ...page,
      total: all.n,
      rows: page.rows.map((r) => {
        const { ck, ...row } = r
        void ck
        return row
      }),
    }
  })
}

function revalidateLeadPages() {
  for (const p of [
    "/dashboard",
    "/dashboard/candidates",
    "/dashboard/employers",
    "/dashboard/hr-services",
    "/dashboard/weekly",
    "/dashboard/monthly",
    "/dashboard/income",
    "/dashboard/meta-ads",
    "/dashboard/google-ads",
    "/dashboard/follow-ups",
    "/dashboard/reports",
    "/dashboard/admin/archived",
    "/dashboard/admin/audit",
    "/dashboard/vacancies",
  ])
    revalidatePath(p)
  // No layout-wide invalidation: archiving a record does not change nav/branding, and
  // revalidatePath(..., "layout") forced the whole dashboard shell to re-render on next navigation.
}
