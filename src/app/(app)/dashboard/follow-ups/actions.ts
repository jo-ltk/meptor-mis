"use server"

import { formOf } from "@/lib/form-input"
import { and, eq } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { z } from "zod"
import { getDb } from "@/db"
import { requireCurrentOrgId } from "@/db/rls"
import * as s from "@/db/schema"
import { runAction } from "@/lib/api"
import { audit } from "@/lib/audit"
import { BusinessRuleError, FOLLOW_UP_OUTCOMES } from "@/lib/business-development/rules"
import * as bd from "@/lib/business-development/service"
import { isISODate, today } from "@/lib/dates"
import { can, leadPermission } from "@/lib/permissions"
import { PermissionError, requireLeadTypeModule, requirePermission } from "@/lib/session"

type Result = { error?: string }

function revalidateFollowUps(list: string) {
  for (const p of ["/dashboard/follow-ups", "/dashboard/my-day", "/dashboard", "/dashboard/weekly", "/dashboard/monthly", "/dashboard/reports", "/dashboard/admin/audit", list])
    revalidatePath(p)
}

const leadInput = z.object({
  id: z.uuid("This recruitment record could not be found."),
  /** The date on screen: the token that says which follow-up is being completed. */
  date: z.string().refine(isISODate, "This recruitment record could not be found."),
  nextDate: z.union([z.literal(""), z.string().refine(isISODate, "Choose a valid next follow-up date.")]),
})

/** Completes the follow-up of a candidate, employer or HR service lead; `nextDate` schedules the following one. Audited. */
export async function completeLeadFollowUpAction(form: FormData): Promise<Result> {
  const result = await runAction(async () => {
    const user = await requirePermission("leads:edit")
    const parsed = leadInput.safeParse(Object.fromEntries(["id", "date", "nextDate"].map((k) => [k, String(form.get(k) ?? "")])))
    if (!parsed.success) throw new BusinessRuleError(parsed.error.issues[0].message)
    const p = parsed.data
    if (p.nextDate && p.nextDate < today()) throw new BusinessRuleError("The next follow-up can't be in the past.")
    const db = getDb()
    const orgId = requireCurrentOrgId()
    const [lead] = await db
      .select()
      .from(s.leads)
      .where(and(eq(s.leads.id, p.id), eq(s.leads.organisationId, orgId)))
      .for("update")
    if (!lead) throw new BusinessRuleError("This recruitment record could not be found.")
    if (!can(user.role, leadPermission(lead.leadType, "edit"))) throw new PermissionError()
    await requireLeadTypeModule(lead.leadType)
    if (lead.archivedAt) throw new BusinessRuleError("This record is archived. An administrator must restore it first.")
    const [hr] = lead.leadType === "hr_service" ? await db.select().from(s.hrServiceLeads).where(eq(s.hrServiceLeads.leadId, lead.id)) : []
    if ((lead.nextFollowUpDate ?? hr?.followUpDate ?? null) !== p.date)
      throw new BusinessRuleError("This follow-up was already completed or moved to another date. Reload the page to see it.")
    const next = p.nextDate || null
    await db.update(s.leads).set({ nextFollowUpDate: next, updatedAt: new Date() }).where(eq(s.leads.id, lead.id))
    if (hr)
      await db
        .update(s.hrServiceLeads)
        .set({ followUpDate: next, followUpStatus: next ? "Pending" : "Completed" })
        .where(eq(s.hrServiceLeads.leadId, lead.id))
    await audit(
      {
        userId: user.id,
        userEmail: user.email,
        action: "lead.follow_up.complete",
        entity: "lead",
        entityId: lead.id,
        details: { leadType: lead.leadType, name: lead.name, followUpDate: p.date, nextFollowUpDate: next },
      },
      db,
    )
    return lead.leadType
  })
  if (!result.ok) return { error: result.error }
  revalidateFollowUps(
    result.data === "candidate" ? "/dashboard/candidates" : result.data === "employer" ? "/dashboard/employers" : "/dashboard/hr-services",
  )
  return {}
}

/** Completes a scheduled Business Development follow-up from the list: the same record as on the enquiry page. */
export async function completeBdFollowUpAction(form: FormData): Promise<Result> {
  const v = (k: string) => String(formOf(form).get(k) ?? "").trim()
  const outcome = v("outcome")
  if (!(FOLLOW_UP_OUTCOMES as readonly string[]).includes(outcome)) return { error: "Choose a valid follow-up outcome." }
  const result = await runAction(() =>
    bd.addFollowUp({
      enquiryId: v("enquiryId"),
      taskId: v("taskId"),
      actualDate: today(),
      outcome: outcome as (typeof FOLLOW_UP_OUTCOMES)[number],
      nextAction: v("nextAction"),
      scheduledDate: v("nextDate"),
    }),
  )
  if (!result.ok) return { error: result.error }
  revalidateFollowUps("/dashboard/business-development")
  revalidatePath(`/dashboard/enquiries/${v("enquiryId")}`)
  return {}
}
