"use server"

import { and, eq, or, sql } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import { z } from "zod"
import * as s from "@/db/schema"
import { isISODate, today } from "@/lib/dates"
import { getDataMode } from "@/lib/settings"
import { PermissionError, requireLeadTypeModule, requirePermission } from "@/lib/session"
import { OrganisationAccessError } from "@/lib/organisation-context"
import { audit } from "@/lib/audit"
import { getCurrentOrgId } from "@/db/rls"
import { withActiveOrganisationContext } from "@/lib/organisation-context"
import { HR_CONSULTATION_STATUSES, HR_CONVERSION_STATUSES, HR_FOLLOW_UP_STATUSES, HR_PROPOSAL_AGREEMENT_STATUSES } from "@/lib/domain"
import { checkLeadDates, readLeadDates } from "@/lib/lead-milestones"
import { recordMilestoneEvents } from "@/lib/lead-milestones-db"
import { contactLockKeys, emailKey, emailKeySql, lockContacts, phoneKey, phoneKeySql, phoneProblem } from "@/lib/contact-keys"

const candidateInput = z.object({
  name: z.string().trim().min(1, "Enter the candidate's name.").max(180),
  enquiryDate: z.string().refine(isISODate, "Enter a valid enquiry date."),
  sourceId: z.coerce.number().int().positive("Choose a lead source."),
  stageId: z.coerce.number().int().positive("Choose a current stage."),
  phone: z
    .string()
    .trim()
    .max(80)
    .superRefine((v, ctx) => {
      const m = phoneProblem(v)
      if (m) ctx.addIssue({ code: "custom", message: m })
    }),
  email: z.union([z.literal(""), z.string().trim().email("Enter a valid email address.")]).pipe(z.string().max(254)),
  jobRole: z.string().trim().max(180),
  location: z.string().trim().max(180),
  assignedTo: z.string().trim().max(180),
  notes: z.string().trim().max(4000),
})

const formValue = (form: FormData, key: string) => String(form.get(key) ?? "")

export type CandidateFormResult = { error?: string; fields?: Record<string, string> }

/** Called from the client form: validation problems come back as a result so the form keeps what was typed. */
async function createCandidate(form: FormData): Promise<CandidateFormResult | undefined> {
  const user = await requirePermission("imports:manage")
  await requireLeadTypeModule("candidate")
  const outcome = await withActiveOrganisationContext(
    user.id,
    user.activeOrganisationId,
    async (tx): Promise<{ id: string } | CandidateFormResult> => {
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
      })
      if (!parsed.success) {
        const fields: Record<string, string> = {}
        for (const issue of parsed.error.issues) {
          const key = String(issue.path[0] ?? "")
          if (key && !fields[key]) fields[key] = issue.message
        }
        return { error: "Some fields need attention.", fields }
      }
      const dates = readLeadDates("candidate", (k) => formValue(form, k))
      const dateProblem = checkLeadDates("candidate", dates, parsed.data.enquiryDate, today())
      if (dateProblem) return { error: dateProblem }

      const [stage] = await tx.select().from(s.stageDefinitions).where(eq(s.stageDefinitions.id, parsed.data.stageId))
      const [source] = await tx.select().from(s.leadSources).where(eq(s.leadSources.id, parsed.data.sourceId))
      if (!stage?.isActive || stage.leadType !== "candidate" || !source?.isActive) {
        return { error: "Choose an active candidate stage and lead source." }
      }

      // Duplicate gate: same phone (last 10 digits) or e-mail as an existing candidate needs an explicit confirmation.
      // The advisory lock (held until this transaction commits) makes check-then-insert atomic for identical
      // simultaneous submissions (double click, retry storm).
      const phone = phoneKey(parsed.data.phone)
      const email = emailKey(parsed.data.email)
      await lockContacts(tx, contactLockKeys("candidate", phone, email))
      if (formValue(form, "confirmDuplicate") !== "yes" && (phone || email)) {
        const [dup] = await tx
          .select({ id: s.leads.id, name: s.leads.name, archivedAt: s.leads.archivedAt })
          .from(s.leads)
          .where(
            and(
              eq(s.leads.leadType, "candidate"),
              or(
                phone ? sql`${phoneKeySql(s.leads.phone)} = ${phone}` : undefined,
                email ? sql`${emailKeySql(s.leads.email)} = ${email}` : undefined,
              ),
            ),
          )
          .limit(1)
        if (dup)
          return {
            error: `A candidate with the same phone or email already exists (${dup.name ?? "unnamed"}${dup.archivedAt ? ", archived" : ""}). Tick the confirmation box to save anyway.`,
            fields: { confirmDuplicate: "duplicate" },
          }
      }

      const isDemo = (await getDataMode(tx)) === "demo"
      const orgId = getCurrentOrgId()!
      const [lead] = await tx
        .insert(s.leads)
        .values({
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
          assignedTo: parsed.data.assignedTo || null,
          notes: parsed.data.notes || null,
          isDemo,
          milestoneDates: dates,
          extra: {},
        })
        .returning({ id: s.leads.id })

      // Only the entry stage is known to have been reached on the enquiry date. A candidate entered at a later stage
      // reached it on an unknown date up to today: record a baseline (same rule as an import snapshot) so it is not
      // counted as a conversion in the enquiry's period.
      const entryStage = stage.rank === 1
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
  )
  if (!("id" in outcome)) return outcome
  revalidatePath("/dashboard", "layout")
  revalidatePath("/dashboard/candidates")
  redirect(`/dashboard/candidates?scope=all&lead=${outcome.id}`)
}

const leadCreateSchema = z.object({
  leadType: z.enum(["employer", "hr_service"]),
  name: z.string().trim().min(1, "Enter the name.").max(180),
  enquiryDate: z.string().refine(isISODate, "Enter a valid enquiry date."),
  sourceId: z.coerce.number().int().positive("Choose a source."),
  stageId: z.coerce.number().int().positive("Choose a stage."),
  contactPerson: z.string().trim().max(180),
  phone: z
    .string()
    .trim()
    .max(80)
    .superRefine((v, ctx) => {
      const m = phoneProblem(v)
      if (m) ctx.addIssue({ code: "custom", message: m })
    }),
  email: z.union([z.literal(""), z.email("Enter a valid email address.")]).pipe(z.string().max(254)),
  location: z.string().trim().max(180),
  notes: z.string().trim().max(4000),
  positionsRequired: z
    .string()
    .trim()
    .max(9, "Positions required is too large.")
    .regex(/^\d*$/, "Positions required must be a whole number."),
  paymentModel: z.string().trim().max(100),
  feeDiscussion: z.string().trim().max(1000),
  serviceType: z.string().trim().max(180),
  conversionStatus: z.string().trim().max(100),
  followUpDate: z.union([z.literal(""), z.string().refine(isISODate, "Enter a valid follow-up date.")]),
  confirmDuplicate: z.boolean(),
  assignedTo: z.string().trim().max(180),
  recruitmentStatus: z.string().trim().max(200),
  placementStatus: z.string().trim().max(200),
  consultationStatus: z.enum(["", ...HR_CONSULTATION_STATUSES], "Choose a valid consultation status."),
  commercialDetails: z.string().trim().max(2000),
  proposalAgreementStatus: z.enum(["", ...HR_PROPOSAL_AGREEMENT_STATUSES], "Choose a valid proposal status."),
  followUpStatus: z.enum(["", ...HR_FOLLOW_UP_STATUSES], "Choose a valid follow-up status."),
})

/** Manual employer and HR-service entry. Candidate entry has its own established form/action. */
async function createRecruitmentLead(form: FormData): Promise<CandidateFormResult | undefined> {
  const user = await requirePermission("imports:manage")
  await requireLeadTypeModule(form.get("leadType") === "employer" ? "employer" : "hr_service")
  const destination = form.get("leadType") === "employer" ? "employers" : "hr-services"
  const outcome = await withActiveOrganisationContext(
    user.id,
    user.activeOrganisationId,
    async (tx): Promise<{ id: string } | { error?: string; fields?: Record<string, string> }> => {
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
        const fields: Record<string, string> = {}
        for (const issue of p.error.issues) {
          const key = String(issue.path[0] ?? "")
          if (key && !fields[key]) fields[key] = issue.message
        }
        return { error: "Some fields need attention.", fields }
      }
      const [stage] = await tx.select().from(s.stageDefinitions).where(eq(s.stageDefinitions.id, p.data.stageId))
      const [source] = await tx.select().from(s.leadSources).where(eq(s.leadSources.id, p.data.sourceId))
      if (!stage?.isActive || stage.leadType !== p.data.leadType || !source?.isActive)
        return { error: "Choose an active source and stage." }
      if (
        p.data.leadType === "hr_service" &&
        p.data.conversionStatus &&
        !(HR_CONVERSION_STATUSES as readonly string[]).includes(p.data.conversionStatus)
      )
        return { error: `Conversion status must be one of: ${HR_CONVERSION_STATUSES.join(", ")}.` }
      const dates = readLeadDates(p.data.leadType, (k) => String(form.get(k) ?? ""))
      const dateProblem = checkLeadDates(p.data.leadType, dates, p.data.enquiryDate, today())
      if (dateProblem) return { error: dateProblem }
      const phone = phoneKey(p.data.phone)
      const email = emailKey(p.data.email)
      await lockContacts(tx, contactLockKeys(p.data.leadType, phone, email))
      if (!p.data.confirmDuplicate && (phone || email)) {
        const [duplicate] = await tx
          .select({ name: s.leads.name })
          .from(s.leads)
          .where(
            and(
              eq(s.leads.leadType, p.data.leadType),
              or(
                phone ? sql`${phoneKeySql(s.leads.phone)} = ${phone}` : undefined,
                email ? sql`${emailKeySql(s.leads.email)} = ${email}` : undefined,
              ),
            ),
          )
          .limit(1)
        if (duplicate)
          return {
            error: `A matching record already exists (${duplicate.name}). Confirm only if this is a separate record.`,
            fields: { confirmDuplicate: "duplicate" },
          }
      }
      const demo = (await getDataMode(tx)) === "demo"
      const orgId = getCurrentOrgId()!
      const [lead] = await tx
        .insert(s.leads)
        .values({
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
          positionsRequired: p.data.leadType === "employer" && p.data.positionsRequired ? Number(p.data.positionsRequired) : null,
          paymentModel: p.data.paymentModel || null,
          feeDiscussion: p.data.feeDiscussion || null,
          assignedTo: p.data.assignedTo || null,
          recruitmentStatus: p.data.leadType === "employer" ? p.data.recruitmentStatus || null : null,
          placementStatus: p.data.leadType === "employer" ? p.data.placementStatus || null : null,
          isDemo: demo,
          milestoneDates: p.data.leadType === "hr_service" ? {} : dates,
          extra: {},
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
      return { id: lead.id }
    },
  )
  if (!("id" in outcome)) return outcome
  revalidatePath("/dashboard")
  revalidatePath("/dashboard/employers")
  revalidatePath("/dashboard/hr-services")
  redirect(`/dashboard/${destination}?scope=all&lead=${outcome.id}`)
}

/**
 * Guard failures (session ended, no permission, module/part off, licence or trial not active, no organisation access)
 * come back as a form message. Thrown, they reach the client as an opaque 500 and replace the form with the error page.
 * Anything else (including Next's redirect) is rethrown unchanged.
 */
async function asFormResult(run: () => Promise<CandidateFormResult | undefined>): Promise<CandidateFormResult | undefined> {
  try {
    return await run()
  } catch (error) {
    if (error instanceof PermissionError || error instanceof OrganisationAccessError) return { error: error.message }
    throw error
  }
}

export async function createCandidateAction(form: FormData): Promise<CandidateFormResult | undefined> {
  return asFormResult(() => createCandidate(form))
}

export async function createRecruitmentLeadAction(form: FormData): Promise<CandidateFormResult | undefined> {
  return asFormResult(() => createRecruitmentLead(form))
}
