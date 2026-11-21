"use server"

import { and, asc, eq, ne, or, sql } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { z } from "zod"
import { getDb } from "@/db"
import * as s from "@/db/schema"
import { runAction } from "@/lib/api"
import { requirePermission } from "@/lib/session"
import { audit } from "@/lib/audit"
import { isISODate } from "@/lib/dates"
import { withUserContext } from "@/db/rls"

/** Lead details + stage history (for the side sheet on the lead pages). */
export async function getLeadDetail(id: string) {
  return runAction(async () => {
    const user = await requirePermission("reports:view")
    return withUserContext(user.id, async () => {
    const leadId = z.uuid().parse(id)
    const db = getDb()
    const [lead] = await db.select().from(s.leads).where(eq(s.leads.id, leadId))
    if (!lead) throw new Error("not found")
    const [stage] = await db.select({ label: s.stageDefinitions.label }).from(s.stageDefinitions).where(eq(s.stageDefinitions.id, lead.stageId))
    const [hr] = await db.select().from(s.hrServiceLeads).where(eq(s.hrServiceLeads.leadId, leadId))
    const [stages, sources] = await Promise.all([
      db.select({ id:s.stageDefinitions.id,label:s.stageDefinitions.label }).from(s.stageDefinitions).where(and(eq(s.stageDefinitions.leadType,lead.leadType),eq(s.stageDefinitions.isActive,true))).orderBy(asc(s.stageDefinitions.sortOrder)),
      db.select({ id:s.leadSources.id,name:s.leadSources.name }).from(s.leadSources).where(eq(s.leadSources.isActive,true)).orderBy(asc(s.leadSources.sortOrder)),
    ])
    const events = await db
      .select({ date: s.leadStageEvents.eventDate, from: s.leadStageEvents.observedFrom, source: s.leadStageEvents.eventSource, stage: s.stageDefinitions.label })
      .from(s.leadStageEvents)
      .innerJoin(s.stageDefinitions, eq(s.stageDefinitions.id, s.leadStageEvents.stageId))
      .where(eq(s.leadStageEvents.leadId, leadId))
      .orderBy(asc(s.leadStageEvents.eventDate), asc(s.leadStageEvents.id))
    const snaps = await db
      .select({ asOf: s.leadSnapshots.asOf, stage: s.stageDefinitions.label })
      .from(s.leadSnapshots)
      .innerJoin(s.stageDefinitions, eq(s.stageDefinitions.id, s.leadSnapshots.stageId))
      .where(eq(s.leadSnapshots.leadId, leadId))
      .orderBy(asc(s.leadSnapshots.asOf))
    return {
      lead: {
        id: lead.id,
        leadType: lead.leadType,
        externalId: lead.externalId,
        name: lead.name,
        enquiryDate: lead.enquiryDate,
        stage: stage?.label ?? null,
        stageId: lead.stageId,
        sourceId: lead.sourceId,
        contactPerson: lead.contactPerson,
        phone: lead.phone,
        email: lead.email,
        location: lead.location,
        assignedTo: lead.assignedTo,
        jobRole: lead.jobRole,
        positionsRequired: lead.positionsRequired,
        paymentModel: lead.paymentModel,
        feeDiscussion: lead.feeDiscussion,
        nonConversionReason: lead.nonConversionReason,
        notes: lead.notes,
        milestoneDates: lead.milestoneDates,
        extra: lead.extra,
        hr: hr ?? null,
      },
      stages,
      sources,
      events,
      snapshots: snaps,
    }
    })
  })
}

const editLeadSchema = z.object({
  id: z.uuid(), leadType: z.enum(["candidate", "employer", "hr_service"]),
  name: z.string().trim().min(1).max(180), enquiryDate: z.string().refine(isISODate),
  sourceId: z.coerce.number().int().positive(), stageId: z.coerce.number().int().positive(),
  contactPerson: z.string().trim().max(180), phone: z.string().trim().max(80), email: z.union([z.literal(""), z.email()]).pipe(z.string().max(254)),
  location: z.string().trim().max(180), notes: z.string().trim().max(4000), jobRole: z.string().trim().max(180),
  positionsRequired: z.string().trim().max(9).regex(/^\d*$/,"Positions must be a whole number."), paymentModel: z.string().trim().max(100), feeDiscussion: z.string().trim().max(1000),
  nonConversionReason: z.string().trim().max(500), serviceType: z.string().trim().max(180), conversionStatus: z.string().trim().max(100),
  followUpDate: z.union([z.literal(""), z.string().refine(isISODate)]),
})

/** Full manual recruitment record update; history is kept in the append-only audit log. */
export async function updateRecruitmentLead(form: FormData) {
 return runAction(async()=>{
  const user = await requirePermission("imports:manage")
  return withUserContext(user.id, async () => {
  const keys = ["id","leadType","name","enquiryDate","sourceId","stageId","contactPerson","phone","email","location","notes","jobRole","positionsRequired","paymentModel","feeDiscussion","nonConversionReason","serviceType","conversionStatus","followUpDate"] as const
  const parsed = editLeadSchema.safeParse(Object.fromEntries(keys.map((k) => [k, String(form.get(k) ?? "")])) )
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Please check the record fields.")
  const p = parsed.data
  const db = getDb()
  const [lead] = await db.select().from(s.leads).where(and(eq(s.leads.id,p.id),eq(s.leads.leadType,p.leadType)))
  if (!lead) throw new Error("This recruitment record could not be found.")
  const [stage] = await db.select().from(s.stageDefinitions).where(and(eq(s.stageDefinitions.id,p.stageId),eq(s.stageDefinitions.leadType,p.leadType),eq(s.stageDefinitions.isActive,true)))
  const [source] = await db.select().from(s.leadSources).where(and(eq(s.leadSources.id,p.sourceId),eq(s.leadSources.isActive,true)))
  if (!stage || !source) throw new Error("Choose an active source and stage for this record type.")
  const digits = p.phone.replace(/\D/g, ""), email = p.email.toLowerCase()
  const dup = await db.select({id:s.leads.id,name:s.leads.name}).from(s.leads).where(and(eq(s.leads.leadType,p.leadType),ne(s.leads.id,p.id),or(
    digits.length >= 7 ? sql`regexp_replace(coalesce(${s.leads.phone}, ''), '[^0-9]', '', 'g') = ${digits}` : undefined,
    email ? sql`lower(coalesce(${s.leads.email}, '')) = ${email}` : undefined,
  ))).limit(1)
  if (dup.length) throw new Error(`Duplicate ${p.leadType} record detected (${dup[0].name}). Resolve it before saving.`)
  const before = { name: lead.name, enquiryDate: lead.enquiryDate, sourceId: lead.sourceId, stageId: lead.stageId, phone: lead.phone, email: lead.email, location: lead.location, notes: lead.notes, jobRole: lead.jobRole, positionsRequired: lead.positionsRequired, paymentModel: lead.paymentModel, feeDiscussion: lead.feeDiscussion, nonConversionReason: lead.nonConversionReason }
  await db.transaction(async (tx) => {
    await tx.update(s.leads).set({
      name:p.name,enquiryDate:p.enquiryDate,sourceRaw:source.name,sourceId:source.id,platform:source.platform,stageId:stage.id,
      contactPerson:p.contactPerson||null,phone:p.phone||null,email:p.email||null,location:p.location||null,notes:p.notes||null,
      jobRole:p.leadType==="candidate"?(p.jobRole||null):lead.jobRole,
      positionsRequired:p.leadType==="employer"?(p.positionsRequired?Number(p.positionsRequired):null):lead.positionsRequired,
      paymentModel:p.leadType==="employer"?(p.paymentModel||null):lead.paymentModel,
      feeDiscussion:p.leadType==="employer"?(p.feeDiscussion||null):lead.feeDiscussion,
      nonConversionReason:p.nonConversionReason||null,updatedAt:new Date(),
    }).where(eq(s.leads.id,p.id))
    if (p.leadType === "hr_service") await tx.insert(s.hrServiceLeads).values({leadId:p.id,serviceType:p.serviceType||null,conversionStatus:p.conversionStatus||null,followUpDate:p.followUpDate||null}).onConflictDoUpdate({target:s.hrServiceLeads.leadId,set:{serviceType:p.serviceType||null,conversionStatus:p.conversionStatus||null,followUpDate:p.followUpDate||null}})
    if (lead.stageId !== stage.id) await tx.insert(s.leadStageEvents).values({leadId:p.id,stageId:stage.id,eventSource:"confirmed",eventDate:p.enquiryDate}).onConflictDoNothing()
    await audit({userId:user.id,userEmail:user.email,action:`${p.leadType}.update.manual`,entity:"lead",entityId:p.id,details:{before,after:p}},tx)
  })
  revalidatePath("/candidates"); revalidatePath("/employers"); revalidatePath("/hr-services"); revalidatePath("/weekly"); revalidatePath("/monthly"); revalidatePath("/income")
  return true
  })
 })
}
