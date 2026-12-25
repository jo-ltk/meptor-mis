"use server"

import { and, eq, sql } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import * as s from "@/db/schema"
import type { Tx } from "@/db"
import { today } from "@/lib/dates"
import { leadPermission } from "@/lib/permissions"
import { PermissionError, requireLeadTypeModule, requirePermission } from "@/lib/session"
import { OrganisationAccessError, withActiveOrganisationContext } from "@/lib/organisation-context"
import { audit } from "@/lib/audit"
import { getCurrentOrgId } from "@/db/rls"
import { HR_CONVERSION_STATUSES } from "@/lib/domain"
import { checkLeadDatesDetailed, readLeadDates } from "@/lib/lead-milestones"
import { recordIntermediateStages, recordMilestoneEvents, stageForMilestones } from "@/lib/lead-milestones-db"
import { contactLockKeys, duplicateContactCondition, emailKey, lockContacts, phoneKey } from "@/lib/contact-keys"
import { candidateInput, entryDbErrorMessage, fieldsFromZod, leadCreateSchema, type FieldErrors } from "@/lib/entry-validation"
import { entryTimer } from "@/lib/entry-timing"
import { withStaleConnectionRetry } from "@/lib/db-retry"
import { classifyDbError, errorRef, logDbError, newRequestId } from "@/lib/db-errors"
import { SaveDeadlineError, saveTimeLeft, withRepeatableSave } from "@/lib/save-deadline"
import { submissionRecordId } from "@/lib/submission-id"
import { featureSchemaStatus } from "@/db/schema-requirements"
import { withIndustry } from "@/lib/recruitment/employer-view"
import { vacancyInputSchema } from "@/lib/recruitment/model"
import { assigneeFor, NOT_IN_TEAM } from "@/lib/recruitment/team"
import { saveVacancy } from "@/lib/recruitment/service"

const formValue = (form: FormData, key: string) => String(form.get(key) ?? "")

export type CandidateFormResult = { error?: string; fields?: FieldErrors; redirectTo?: string }

type StageSourceMode = {
  stage: { id: number; isActive: boolean; leadType: string; rank: number | null; label: string; category: string } | null
  source: { id: number; isActive: boolean; name: string; platform: string } | null
  isDemo: boolean
}

/**
 * Stage + source + data mode in ONE statement. These were three sequential round trips inside the save
 * transaction (stage, source, getDataMode), each ~190 ms from Vercel to Supabase. The organisation filter
 * is explicit as well as RLS: a stage/source id from another organisation is refused, never attached.
 */
async function loadStageSourceMode(tx: Tx, orgId: string, stageId: number, sourceId: number): Promise<StageSourceMode> {
  const res = await tx.execute(sql`
    select 'stage' as kind, id, is_active, lead_type, rank, label, category, null::text as name, null::text as platform, null::text as mode
      from stage_definitions where id = ${stageId} and organisation_id = ${orgId}::uuid
    union all
    select 'source', id, is_active, null, null, null, null, name, platform, null
      from lead_sources where id = ${sourceId} and organisation_id = ${orgId}::uuid
    union all
    select 'mode', null, null, null, null, null, null, null, null, value #>> '{}'
      from settings where organisation_id = ${orgId}::uuid and key = 'dataMode'`)
  type Row = {
    kind: string
    id: number | null
    is_active: boolean | null
    lead_type: string | null
    rank: number | null
    label: string | null
    category: string | null
    name: string | null
    platform: string | null
    mode: string | null
  }
  const rows = (Array.isArray(res) ? res : ((res as { rows?: Row[] }).rows ?? [])) as Row[]
  const stage = rows.find((r) => r.kind === "stage")
  const source = rows.find((r) => r.kind === "source")
  return {
    stage: stage
      ? { id: stage.id!, isActive: stage.is_active === true, leadType: stage.lead_type!, rank: stage.rank, label: stage.label!, category: stage.category! }
      : null,
    source: source ? { id: source.id!, isActive: source.is_active === true, name: source.name!, platform: source.platform! } : null,
    isDemo: rows.find((r) => r.kind === "mode")?.mode === "demo",
  }
}

/** The existing record with the same phone/e-mail in this organisation, if any (see duplicateContactCondition). */
async function findDuplicate(tx: Tx, orgId: string, leadType: string, phone: string | null, email: string | null, isDemo: boolean) {
  if (!phone && !email) return null
  const [dup] = await tx
    .select({ id: s.leads.id, name: s.leads.name, phone: s.leads.phone, email: s.leads.email, archivedAt: s.leads.archivedAt })
    .from(s.leads)
    .where(
      and(
        eq(s.leads.organisationId, orgId),
        eq(s.leads.leadType, leadType),
        // Archived originals count too: the person is already on file and can be restored. The warning says so and
        // links to the record. Records from the other data mode (demo vs live) are never visible, so never warned about.
        eq(s.leads.isDemo, isDemo),
        duplicateContactCondition({ phone: s.leads.phone, email: s.leads.email }, phone, email),
      ),
    )
    // An active record is the more useful one to point at.
    .orderBy(sql`${s.leads.archivedAt} IS NOT NULL`)
    .limit(1)
  return dup ?? null
}

/** The record an earlier attempt of the same form submission already saved, if any. */
async function savedBySubmission(tx: Tx, orgId: string, id: string | null) {
  if (!id) return null
  const [saved] = await tx
    .select({ id: s.leads.id })
    .from(s.leads)
    .where(and(eq(s.leads.id, id), eq(s.leads.organisationId, orgId)))
    .limit(1)
  return saved ?? null
}

/** The warning's extra words and link for the record it found. */
function duplicatePointer(dup: { id: string; archivedAt: Date | null }, leadType: string) {
  const page = leadType === "candidate" ? "candidates" : leadType === "employer" ? "employers" : "hr-services"
  return {
    archived: dup.archivedAt ? " That record is archived; an administrator can restore it from Archived records." : "",
    duplicateHref: `/dashboard/${page}?scope=all&lead=${dup.id}`,
  }
}

/** Which contact detail matched, in plain words, so the warning says why it appeared. */
function duplicateMatch(dup: { phone: string | null; email: string | null }, phone: string | null, email: string | null) {
  const parts = [
    phone && phoneKey(dup.phone) === phone ? "the same phone number" : null,
    email && emailKey(dup.email) === email ? "the same email address" : null,
  ].filter(Boolean)
  return parts.length ? parts.join(" and ") : "the same phone number or email address"
}

/** Joined needs its job on record (stage-sync.ts), and a new candidate has none yet. */
const JOIN_NEW = "Joined needs the job they took. Save them as Selected without a joining date, then share the CV for that job on their Jobs tab and press Joined."

/** Called from the client form: validation problems come back as a result so the form keeps what was typed. */
async function createCandidate(form: FormData): Promise<CandidateFormResult | undefined> {
  const timer = entryTimer("candidate")
  const user = await requirePermission("leads:edit")
  await requireLeadTypeModule("candidate")
  timer.mark("permission")
  // Validate before opening the organisation transaction: a form that needs fixing should not pay for
  // membership resolution, a transaction and its identity setup, then roll back.
  const parsed = candidateInput.safeParse({
    name: formValue(form, "name"),
    enquiryDate: formValue(form, "enquiryDate"),
    sourceId: formValue(form, "sourceId"),
    stageId: formValue(form, "stageId"),
    phone: formValue(form, "phone"),
    email: formValue(form, "email"),
    jobRole: formValue(form, "jobRole"),
    location: formValue(form, "location"),
    assignedTo: formValue(form, "assignedTo"),
    notes: formValue(form, "notes"),
    followUpDate: formValue(form, "followUpDate"),
  })
  if (!parsed.success) {
    timer.done("rejected")
    return { error: "Some fields need attention.", fields: fieldsFromZod(parsed.error) }
  }
  const dates = readLeadDates("candidate", (k) => formValue(form, k))
  const dateProblem = checkLeadDatesDetailed("candidate", dates, parsed.data.enquiryDate, today())
  if (dateProblem) {
    timer.done("rejected")
    return { error: dateProblem.message, fields: { [dateProblem.field]: dateProblem.message } }
  }
  timer.mark("validate")
  const outcome = await withStaleConnectionRetry(() => withActiveOrganisationContext(
    user.id,
    user.activeOrganisationId,
    async (tx): Promise<{ id: string } | CandidateFormResult> => {
      const orgId = getCurrentOrgId()!
      const { stage: chosenStage, source, isDemo } = await loadStageSourceMode(tx, orgId, parsed.data.stageId, parsed.data.sourceId)
      if (!chosenStage?.isActive || chosenStage.leadType !== "candidate")
        return { error: "Choose an active candidate stage.", fields: { stageId: "Choose an active candidate stage." } }
      if (!source?.isActive) return { error: "Choose an active lead source.", fields: { sourceId: "Choose an active lead source." } }
      const assignedTo = await assigneeFor(tx, orgId, parsed.data.assignedTo)
      if (assignedTo === undefined) return { error: NOT_IN_TEAM, fields: { assignedTo: NOT_IN_TEAM } }
      const stage = await stageForMilestones(tx, orgId, "candidate", chosenStage, dates)
      if (stage.category === "won") return { error: JOIN_NEW, fields: { [dates.joining_date ? "date_joining_date" : "stageId"]: JOIN_NEW } }

      // Duplicate gate: same phone (last 10 digits) or e-mail as an existing candidate needs an explicit confirmation.
      // The advisory lock (held until this transaction commits) makes check-then-insert atomic for identical
      // simultaneous submissions (double click, retry storm).
      const phone = phoneKey(parsed.data.phone)
      const email = emailKey(parsed.data.email)
      const submissionId = submissionRecordId(orgId, user.id, formValue(form, "submissionKey"))
      await lockContacts(tx, [...(submissionId ? [`lead:submission:${submissionId}`] : []), ...contactLockKeys("candidate", phone, email)])
      const saved = await savedBySubmission(tx, orgId, submissionId)
      if (saved) return saved
      if (formValue(form, "confirmDuplicate") !== "yes") {
        const dup = await findDuplicate(tx, orgId, "candidate", phone, email, isDemo)
        if (dup) {
          const message = `Not saved yet — possible duplicate: “${dup.name ?? "unnamed"}” already has ${duplicateMatch(dup, phone, email)}.${duplicatePointer(dup, "candidate").archived} Check that candidate first. If this is a different candidate, tick the box below and save again.`
          // Full message on the field too: focus moves to the checkbox, so the top alert alone can be off-screen.
          return { error: message, fields: { confirmDuplicate: message, duplicateHref: duplicatePointer(dup, "candidate").duplicateHref } }
        }
      }

      const [lead] = await tx
        .insert(s.leads)
        .values({
          ...(submissionId ? { id: submissionId } : {}),
          organisationId: orgId,
          leadType: "candidate",
          name: parsed.data.name,
          enquiryDate: parsed.data.enquiryDate,
          sourceRaw: source.name,
          sourceId: source.id,
          platform: source.platform,
          stageId: stage.id,
          phone: parsed.data.phone || null,
          email: parsed.data.email || null,
          jobRole: parsed.data.jobRole || null,
          location: parsed.data.location || null,
          assignedTo,
          notes: parsed.data.notes || null,
          nextFollowUpDate: parsed.data.followUpDate || null,
          isDemo,
          milestoneDates: dates,
          extra: {},
        })
        .returning({ id: s.leads.id })

      // Only the entry stage is known to have been reached on the enquiry date. A candidate entered at a later stage
      // reached it on an unknown date up to today: record a baseline (same rule as an import snapshot) so it is not
      // counted as a conversion in the enquiry's period.
      const entryStage = stage.rank === 1
      if (stage.rank !== null && stage.rank > 1)
        await recordIntermediateStages(tx, lead.id, "candidate", 0, stage.rank, "baseline", today())
      await tx
        .insert(s.leadStageEvents)
        .values({
          organisationId: orgId,
          leadId: lead.id,
          stageId: stage.id,
          eventSource: entryStage ? "confirmed" : "baseline",
          eventDate: entryStage ? parsed.data.enquiryDate : today(),
        })
        .onConflictDoNothing()
      await recordMilestoneEvents(tx, lead.id, "candidate", {}, dates)
      // Audit stays inside the transaction: a saved candidate without its audit row (or the reverse) is worse
      // than the one insert it costs, and the audit RLS policy requires this verified-identity transaction.
      await audit(
        {
          userId: user.id,
          userEmail: user.email,
          action: "candidate.create.manual",
          entity: "lead",
          entityId: lead.id,
          details: { leadType: "candidate", stage: stage.label, source: source.name },
        },
        tx,
      )
      return { id: lead.id }
    },
  ))
  timer.mark("tx")
  if (!("id" in outcome)) {
    timer.done("rejected")
    return outcome
  }
  // The list we redirect to, plus the pages whose counts/reports include the new record (stale until
  // reload otherwise when staff navigate there next).
  revalidatePath("/dashboard/candidates")
  revalidatePath("/dashboard")
  revalidatePath("/dashboard/weekly")
  revalidatePath("/dashboard/monthly")
  revalidatePath("/dashboard/income")
  revalidatePath("/dashboard/meta-ads")
  revalidatePath("/dashboard/google-ads")
  revalidatePath("/dashboard/follow-ups")
  revalidatePath("/dashboard/vacancies")
  revalidatePath("/dashboard/reports")
  revalidatePath("/dashboard/admin/audit")
  timer.done("saved")
  // Return the destination instead of redirect(): a server redirect makes this
  // response render the candidates page first, so a slow/failing list render kept
  // the form locked on "Saving..." (and could surface as a client exception).
  return { redirectTo: `/dashboard/candidates?scope=all&lead=${outcome.id}` }
}

/** Manual employer and HR-service entry. Candidate entry has its own established form/action. */
async function createRecruitmentLead(form: FormData): Promise<CandidateFormResult | undefined> {
  const timer = entryTimer(form.get("leadType") === "employer" ? "employer" : "hr_service")
  const user = await requirePermission(leadPermission(String(form.get("leadType") ?? ""), "edit"))
  await requireLeadTypeModule(form.get("leadType") === "employer" ? "employer" : "hr_service")
  const destination = form.get("leadType") === "employer" ? "employers" : "hr-services"
  timer.mark("permission")
  const raw = Object.fromEntries(
    [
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
      "positionsRequired",
      "paymentModel",
      "feeDiscussion",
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
    ].map((k) => [k, String(form.get(k) ?? "")]),
  )
  const p = leadCreateSchema.safeParse({ ...raw, confirmDuplicate: form.get("confirmDuplicate") === "yes" })
  if (!p.success) {
    timer.done("rejected")
    return { error: "Some fields need attention.", fields: fieldsFromZod(p.error) }
  }
  if (
    p.data.leadType === "hr_service" &&
    p.data.conversionStatus &&
    !(HR_CONVERSION_STATUSES as readonly string[]).includes(p.data.conversionStatus)
  ) {
    timer.done("rejected")
    const message = `Conversion status must be one of: ${HR_CONVERSION_STATUSES.join(", ")}.`
    return { error: message, fields: { conversionStatus: message } }
  }
  // The employer form can name the first role they are hiring for: it becomes a vacancy in the same save.
  const industry = formValue(form, "industry").trim().slice(0, 120)
  const role = p.data.leadType === "employer" ? formValue(form, "vacancyTitle").trim() : ""
  const vacancy = role
    ? vacancyInputSchema.safeParse({
        employerLeadId: "00000000-0000-4000-8000-000000000000",
        title: role,
        positions: Number(p.data.positionsRequired) || 1,
        location: p.data.location,
        requirements: formValue(form, "vacancyRequirements"),
        openedDate: p.data.enquiryDate,
      })
    : null
  if (vacancy && !vacancy.success) {
    timer.done("rejected")
    const issue = vacancy.error.issues[0]
    const field = issue.path[0] === "requirements" ? "vacancyRequirements" : issue.path[0] === "positions" ? "positionsRequired" : "vacancyTitle"
    return { error: "Some fields need attention.", fields: { [field]: issue.message } }
  }
  const dates = readLeadDates(p.data.leadType, (k) => String(form.get(k) ?? ""))
  const dateProblem = checkLeadDatesDetailed(p.data.leadType, dates, p.data.enquiryDate, today())
  if (dateProblem) {
    timer.done("rejected")
    return { error: dateProblem.message, fields: { [dateProblem.field]: dateProblem.message } }
  }
  timer.mark("validate")
  const outcome = await withStaleConnectionRetry(() => withActiveOrganisationContext(
    user.id,
    user.activeOrganisationId,
    async (tx): Promise<{ id: string } | CandidateFormResult> => {
      const orgId = getCurrentOrgId()!
      const { stage: chosenStage, source, isDemo } = await loadStageSourceMode(tx, orgId, p.data.stageId, p.data.sourceId)
      if (!chosenStage?.isActive || chosenStage.leadType !== p.data.leadType)
        return { error: "Choose an active stage.", fields: { stageId: "Choose an active stage." } }
      if (!source?.isActive) return { error: "Choose an active source.", fields: { sourceId: "Choose an active source." } }
      const assignedTo = await assigneeFor(tx, orgId, p.data.assignedTo)
      if (assignedTo === undefined) return { error: NOT_IN_TEAM, fields: { assignedTo: NOT_IN_TEAM } }
      const stage = await stageForMilestones(tx, orgId, p.data.leadType, chosenStage, dates)
      const phone = phoneKey(p.data.phone)
      const email = emailKey(p.data.email)
      const submissionId = submissionRecordId(orgId, user.id, formValue(form, "submissionKey"))
      await lockContacts(tx, [...(submissionId ? [`lead:submission:${submissionId}`] : []), ...contactLockKeys(p.data.leadType, phone, email)])
      const saved = await savedBySubmission(tx, orgId, submissionId)
      if (saved) return saved
      if (!p.data.confirmDuplicate) {
        const duplicate = await findDuplicate(tx, orgId, p.data.leadType, phone, email, isDemo)
        if (duplicate) {
          const kind = p.data.leadType === "employer" ? "employer" : "HR service enquiry"
          const message = `Not saved yet — possible duplicate: “${duplicate.name}” already has ${duplicateMatch(duplicate, phone, email)}.${duplicatePointer(duplicate, p.data.leadType).archived} Check that ${kind} first. If this is a different ${kind}, tick the box below and save again.`
          return {
            error: message,
            fields: { confirmDuplicate: message, duplicateHref: duplicatePointer(duplicate, p.data.leadType).duplicateHref },
          }
        }
      }
      if (vacancy && (await featureSchemaStatus(tx)).vacancies !== "ready")
        return {
          error: "Some fields need attention.",
          fields: { vacancyTitle: "Vacancies are not set up in this workspace yet. Clear this field and describe the need in the notes." },
        }
      const [lead] = await tx
        .insert(s.leads)
        .values({
          ...(submissionId ? { id: submissionId } : {}),
          organisationId: orgId,
          leadType: p.data.leadType,
          name: p.data.name,
          enquiryDate: p.data.enquiryDate,
          sourceRaw: source.name,
          sourceId: source.id,
          platform: source.platform,
          stageId: stage.id,
          contactPerson: p.data.contactPerson || null,
          phone: p.data.phone || null,
          email: p.data.email || null,
          location: p.data.location || null,
          notes: p.data.notes || null,
          nextFollowUpDate: p.data.followUpDate || null,
          positionsRequired: p.data.leadType === "employer" && p.data.positionsRequired ? Number(p.data.positionsRequired) : null,
          paymentModel: p.data.paymentModel || null,
          feeDiscussion: p.data.feeDiscussion || null,
          assignedTo,
          recruitmentStatus: p.data.leadType === "employer" ? p.data.recruitmentStatus || null : null,
          placementStatus: p.data.leadType === "employer" ? p.data.placementStatus || null : null,
          isDemo,
          milestoneDates: p.data.leadType === "hr_service" ? {} : dates,
          extra: p.data.leadType === "employer" ? withIndustry({}, industry) : {},
        })
        .returning({ id: s.leads.id })
      if (p.data.leadType === "hr_service")
        await tx.insert(s.hrServiceLeads).values({
          organisationId: orgId,
          leadId: lead.id,
          serviceType: p.data.serviceType || null,
          conversionStatus: p.data.conversionStatus || null,
          followUpDate: p.data.followUpDate || null,
          consultationStatus: p.data.consultationStatus || null,
          commercialDetails: p.data.commercialDetails || null,
          proposalAgreementStatus: p.data.proposalAgreementStatus || null,
          followUpStatus: p.data.followUpStatus || null,
          consultationDate: dates.consultation_date ?? null,
          commercialDiscussionDate: dates.commercial_discussion_date ?? null,
          proposalDate: dates.proposal_date ?? null,
          agreementDate: dates.agreement_date ?? null,
        })
      if (stage.rank !== null && stage.rank > 1)
        await recordIntermediateStages(tx, lead.id, p.data.leadType, 0, stage.rank, "baseline", today())
      await tx
        .insert(s.leadStageEvents)
        .values({
          organisationId: orgId,
          leadId: lead.id,
          stageId: stage.id,
          eventSource: stage.rank === 1 ? "confirmed" : "baseline",
          eventDate: stage.rank === 1 ? p.data.enquiryDate : today(),
        })
        .onConflictDoNothing()
      await recordMilestoneEvents(tx, lead.id, p.data.leadType, {}, dates)
      await audit(
        {
          userId: user.id,
          userEmail: user.email,
          action: `${p.data.leadType}.create.manual`,
          entity: "lead",
          entityId: lead.id,
          details: { leadType: p.data.leadType, stage: stage.label, source: source.name },
        },
        tx,
      )
      if (vacancy) await saveVacancy(tx, orgId, user, { ...vacancy.data, employerLeadId: lead.id })
      return { id: lead.id }
    },
  ))
  timer.mark("tx")
  if (!("id" in outcome)) {
    timer.done("rejected")
    return outcome
  }
  revalidatePath(`/dashboard/${destination}`)
  revalidatePath("/dashboard")
  revalidatePath("/dashboard/weekly")
  revalidatePath("/dashboard/monthly")
  revalidatePath("/dashboard/income")
  revalidatePath("/dashboard/meta-ads")
  revalidatePath("/dashboard/google-ads")
  revalidatePath("/dashboard/follow-ups")
  revalidatePath("/dashboard/vacancies")
  revalidatePath("/dashboard/reports")
  revalidatePath("/dashboard/admin/audit")
  timer.done("saved")
  return { redirectTo: `/dashboard/${destination}?scope=all&lead=${outcome.id}` }
}

/** Next.js control flow (redirect/notFound thrown after the save commits) must pass through untouched. */
function isNextControlFlow(error: unknown): boolean {
  const digest = (error as { digest?: unknown } | null)?.digest
  if (typeof digest === "string" && (digest.startsWith("NEXT_REDIRECT") || digest.startsWith("NEXT_NOT_FOUND"))) return true
  const message = error instanceof Error ? error.message : ""
  return message.startsWith("NEXT_REDIRECT") || message.startsWith("NEXT_NOT_FOUND") || message.startsWith("REDIRECT:")
}

function isUnexplained(error: unknown): boolean {
  if (isNextControlFlow(error) || error instanceof PermissionError || error instanceof OrganisationAccessError) return false
  return classifyDbError(error).code === "UNKNOWN"
}

/**
 * Every save failure comes back as a form message; only Next's redirect/notFound control flow is rethrown.
 * Anything else thrown across the server-action boundary reaches the client as Next's masked production
 * error — "Minified React error #441" — which is how an unmapped database/pooler failure (for example a
 * connection drop on an otherwise valid candidate with blank optional fields) used to look. The raw error
 * is never returned: the server log gets its name and database code only (no form values, no query text).
 */
async function asFormResult(form: FormData, create: (form: FormData) => Promise<CandidateFormResult | undefined>): Promise<CandidateFormResult | undefined> {
  try {
    return await withRepeatableSave(() => create(form).catch(async (error: unknown) => {
      // Known short outages were already retried where they happened. A failure nobody can name gets one more try, which is only safe
      // because the submission key makes a repeated save return the first one's record.
      if (!formValue(form, "submissionKey") || !isUnexplained(error) || (saveTimeLeft() ?? 0) < 1_000) throw error
      logDbError("candidate", error, `${newRequestId()} (retrying once)`)
      await new Promise((resolve) => setTimeout(resolve, 300))
      return create(form)
    }))
  } catch (error) {
    if (isNextControlFlow(error)) throw error
    if (error instanceof PermissionError || error instanceof OrganisationAccessError || error instanceof SaveDeadlineError)
      return { error: error.message }
    const requestId = newRequestId()
    const classified = logDbError("candidate", error, requestId)
    const ref = errorRef(classified.code, requestId)
    const dbMessage = entryDbErrorMessage(error, ref)
    if (dbMessage) return { error: dbMessage }
    return {
      error: `Saving failed for an unexpected reason, so nothing was saved. Your entries are still here — try again, and tell your administrator if it keeps happening.${ref}`,
    }
  }
}

export async function createCandidateAction(form: FormData): Promise<CandidateFormResult | undefined> {
  return asFormResult(form, createCandidate)
}

export async function createRecruitmentLeadAction(form: FormData): Promise<CandidateFormResult | undefined> {
  return asFormResult(form, createRecruitmentLead)
}
