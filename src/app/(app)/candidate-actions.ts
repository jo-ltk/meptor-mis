"use server"

import { eq } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import { z } from "zod"
import { getDb } from "@/db"
import * as s from "@/db/schema"
import { isISODate } from "@/lib/dates"
import { getDataMode } from "@/lib/settings"
import { requirePermission } from "@/lib/session"

const candidateInput = z.object({
  name: z.string().trim().min(1, "Enter the candidate's name.").max(180),
  enquiryDate: z.string().refine(isISODate, "Enter a valid enquiry date."),
  sourceId: z.coerce.number().int().positive("Choose a lead source."),
  stageId: z.coerce.number().int().positive("Choose a current stage."),
  phone: z.string().trim().max(80),
  email: z.union([z.literal(""), z.string().trim().email("Enter a valid email address.")]).pipe(z.string().max(254)),
  jobRole: z.string().trim().max(180),
  location: z.string().trim().max(180),
  notes: z.string().trim().max(4000),
})

const formValue = (form: FormData, key: string) => String(form.get(key) ?? "")

export async function createCandidateAction(form: FormData) {
  const user = await requirePermission("imports:manage")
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

    await tx.insert(s.leadStageEvents).values({
      leadId: lead.id,
      stageId: stage.id,
      eventSource: "confirmed",
      eventDate: parsed.data.enquiryDate,
    }).onConflictDoNothing()
    await tx.insert(s.auditLogs).values({
      userId: user.id,
      userEmail: user.email,
      action: "candidate.create.manual",
      entity: "lead",
      entityId: lead.id,
      details: { leadType: "candidate", stage: stage.label, source: source.name },
    })
    return lead.id
  })

  revalidatePath("/", "layout")
  revalidatePath("/candidates")
  redirect(`/candidates?scope=all&lead=${leadId}`)
}
