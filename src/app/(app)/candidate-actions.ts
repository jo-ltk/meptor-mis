"use server"

import { and, eq, or, sql } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import { z } from "zod"
import { getDb } from "@/db"
import * as s from "@/db/schema"
import { isISODate, today } from "@/lib/dates"
import { getDataMode } from "@/lib/settings"
import { requirePermission } from "@/lib/session"
import { audit } from "@/lib/audit"
import { withUserContext } from "@/db/rls"
import { contactLockKeys, emailKey, emailKeySql, lockContacts, phoneKey, phoneKeySql, phoneProblem } from "@/lib/contact-keys"

const candidateInput = z.object({
  name: z.string().trim().min(1, "Enter the candidate's name.").max(180),
  enquiryDate: z.string().refine(isISODate, "Enter a valid enquiry date."),
  sourceId: z.coerce.number().int().positive("Choose a lead source."),
  stageId: z.coerce.number().int().positive("Choose a current stage."),
  phone: z.string().trim().max(80).superRefine((v, ctx) => { const m = phoneProblem(v); if (m) ctx.addIssue({ code: "custom", message: m }) }),
  email: z.union([z.literal(""), z.string().trim().email("Enter a valid email address.")]).pipe(z.string().max(254)),
  jobRole: z.string().trim().max(180),
  location: z.string().trim().max(180),
  notes: z.string().trim().max(4000),
})

const formValue = (form: FormData, key: string) => String(form.get(key) ?? "")

export async function createCandidateAction(form: FormData) {
  const user = await requirePermission("imports:manage")
  const leadId = await withUserContext(user.id, async () => {
  const parsed = candidateInput.safeParse({
    name: formValue(form, "name"),
    enquiryDate: formValue(form, "enquiryDate"),
    sourceId: formValue(form, "sourceId"),
    stageId: formValue(form, "stageId"),
    phone: formValue(form, "phone"),
    email: formValue(form, "email"),
    jobRole: formValue(form, "jobRole"),
    location: formValue(form, "location"),
    notes: formValue(form, "notes"),
  })
  if (!parsed.success) {
    redirect(`/candidates/new?error=${encodeURIComponent(parsed.error.issues[0]?.message ?? "Check the form fields.")}`)
  }

  const db = getDb()
  const [stage] = await db.select().from(s.stageDefinitions).where(eq(s.stageDefinitions.id, parsed.data.stageId))
  const [source] = await db.select().from(s.leadSources).where(eq(s.leadSources.id, parsed.data.sourceId))
  if (!stage?.isActive || stage.leadType !== "candidate" || !source?.isActive) {
    redirect("/candidates/new?error=Choose%20an%20active%20candidate%20stage%20and%20lead%20source.")
  }

  // Duplicate gate: same phone (last 10 digits) or e-mail as an existing candidate needs an explicit confirmation.
  // The advisory lock (held until this transaction commits) makes check-then-insert atomic for identical
  // simultaneous submissions (double click, retry storm).
  const phone = phoneKey(parsed.data.phone)
  const email = emailKey(parsed.data.email)
  await lockContacts(db, contactLockKeys("candidate", phone, email))
  if (formValue(form, "confirmDuplicate") !== "yes" && (phone || email)) {
    const [dup] = await db.select({ id: s.leads.id, name: s.leads.name, archivedAt: s.leads.archivedAt }).from(s.leads).where(and(eq(s.leads.leadType, "candidate"), or(
      phone ? sql`${phoneKeySql(s.leads.phone)} = ${phone}` : undefined,
      email ? sql`${emailKeySql(s.leads.email)} = ${email}` : undefined,
    ))).limit(1)
    if (dup) redirect(`/candidates/new?error=${encodeURIComponent(`A candidate with the same phone or email already exists (${dup.name ?? "unnamed"}${dup.archivedAt ? ", archived" : ""}). Tick the confirmation box to save anyway.`)}`)
  }

  const isDemo = (await getDataMode(db)) === "demo"
  const leadId = await db.transaction(async (tx) => {
    const [lead] = await tx.insert(s.leads).values({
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
      notes: parsed.data.notes || null,
      isDemo,
      milestoneDates: {},
      extra: {},
    }).returning({ id: s.leads.id })

    // Only the entry stage is known to have been reached on the enquiry date. A candidate entered at a later stage
    // reached it on an unknown date up to today: record a baseline (same rule as an import snapshot) so it is not
    // counted as a conversion in the enquiry's period.
    const entryStage = stage.rank === 1
    await tx.insert(s.leadStageEvents).values({
      leadId: lead.id,
      stageId: stage.id,
      eventSource: entryStage ? "confirmed" : "baseline",
      eventDate: entryStage ? parsed.data.enquiryDate : today(),
    }).onConflictDoNothing()
    await audit({
      userId: user.id,
      userEmail: user.email,
      action: "candidate.create.manual",
      entity: "lead",
      entityId: lead.id,
      details: { leadType: "candidate", stage: stage.label, source: source.name },
    }, tx)
    return lead.id
  })

  return leadId
  })
  revalidatePath("/", "layout")
  revalidatePath("/candidates")
  redirect(`/candidates?scope=all&lead=${leadId}`)
}

const leadCreateSchema = z.object({
  leadType: z.enum(["employer", "hr_service"]), name: z.string().trim().min(1).max(180),
  enquiryDate: z.string().refine(isISODate), sourceId: z.coerce.number().int().positive(), stageId: z.coerce.number().int().positive(),
  contactPerson: z.string().trim().max(180), phone: z.string().trim().max(80).superRefine((v, ctx) => { const m = phoneProblem(v); if (m) ctx.addIssue({ code: "custom", message: m }) }), email: z.union([z.literal(""),z.email()]).pipe(z.string().max(254)),
  location: z.string().trim().max(180), notes: z.string().trim().max(4000), positionsRequired: z.string().trim().max(9).regex(/^\d*$/),
  paymentModel: z.string().trim().max(100), feeDiscussion: z.string().trim().max(1000), serviceType: z.string().trim().max(180),
  conversionStatus: z.string().trim().max(100), followUpDate: z.union([z.literal(""),z.string().refine(isISODate)]), confirmDuplicate: z.boolean(),
})

/** Manual employer and HR-service entry. Candidate entry has its own established form/action. */
export async function createRecruitmentLeadAction(form: FormData) {
  const user = await requirePermission("imports:manage")
  const destination = form.get("leadType") === "employer" ? "employers" : "hr-services"
  const id = await withUserContext(user.id, async () => {
  const raw = Object.fromEntries(["leadType","name","enquiryDate","sourceId","stageId","contactPerson","phone","email","location","notes","positionsRequired","paymentModel","feeDiscussion","serviceType","conversionStatus","followUpDate"].map((k)=>[k,String(form.get(k)??"")]))
  const p = leadCreateSchema.safeParse({...raw,confirmDuplicate:form.get("confirmDuplicate")==="yes"})
  if(!p.success) redirect(`/leads/new?type=${raw.leadType}&error=${encodeURIComponent(p.error.issues[0]?.message??"Check the form fields.")}`)
  const db=getDb()
  const [stage]=await db.select().from(s.stageDefinitions).where(eq(s.stageDefinitions.id,p.data.stageId))
  const [source]=await db.select().from(s.leadSources).where(eq(s.leadSources.id,p.data.sourceId))
  if(!stage?.isActive||stage.leadType!==p.data.leadType||!source?.isActive) redirect(`/leads/new?type=${p.data.leadType}&error=${encodeURIComponent("Choose an active source and stage.")}`)
  const phone=phoneKey(p.data.phone); const email=emailKey(p.data.email)
  await lockContacts(db,contactLockKeys(p.data.leadType,phone,email))
  if(!p.data.confirmDuplicate&&(phone||email)){
    const [duplicate]=await db.select({name:s.leads.name}).from(s.leads).where(and(eq(s.leads.leadType,p.data.leadType),or(phone?sql`${phoneKeySql(s.leads.phone)} = ${phone}`:undefined,email?sql`${emailKeySql(s.leads.email)} = ${email}`:undefined))).limit(1)
    if(duplicate) redirect(`/leads/new?type=${p.data.leadType}&error=${encodeURIComponent(`A matching record already exists (${duplicate.name}). Confirm only if this is a separate record.`)}`)
  }
  const demo=(await getDataMode(db))==="demo"
  const id=await db.transaction(async(tx)=>{
    const [lead]=await tx.insert(s.leads).values({leadType:p.data.leadType,name:p.data.name,enquiryDate:p.data.enquiryDate,sourceRaw:source.name,sourceId:source.id,platform:source.platform,stageId:stage.id,contactPerson:p.data.contactPerson||null,phone:p.data.phone||null,email:p.data.email||null,location:p.data.location||null,notes:p.data.notes||null,positionsRequired:p.data.leadType==="employer"&&p.data.positionsRequired?Number(p.data.positionsRequired):null,paymentModel:p.data.paymentModel||null,feeDiscussion:p.data.feeDiscussion||null,isDemo:demo,milestoneDates:{},extra:{}}).returning({id:s.leads.id})
    if(p.data.leadType==="hr_service") await tx.insert(s.hrServiceLeads).values({leadId:lead.id,serviceType:p.data.serviceType||null,conversionStatus:p.data.conversionStatus||null,followUpDate:p.data.followUpDate||null})
    await tx.insert(s.leadStageEvents).values({leadId:lead.id,stageId:stage.id,eventSource:stage.rank===1?"confirmed":"baseline",eventDate:stage.rank===1?p.data.enquiryDate:today()}).onConflictDoNothing()
    await audit({userId:user.id,userEmail:user.email,action:`${p.data.leadType}.create.manual`,entity:"lead",entityId:lead.id,details:{leadType:p.data.leadType,stage:stage.label,source:source.name}},tx)
    return lead.id
  })
  return id
  })
  revalidatePath("/"); revalidatePath("/employers"); revalidatePath("/hr-services")
  redirect(`/${destination}?scope=all&lead=${id}`)
}
