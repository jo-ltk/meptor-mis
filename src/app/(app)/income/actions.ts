"use server"

import { and, eq, ne } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { z } from "zod"
import { getDb } from "@/db"
import * as s from "@/db/schema"
import { runAction } from "@/lib/api"
import { audit } from "@/lib/audit"
import { fiscalYearStart, isISODate, monthStart, quarterRange } from "@/lib/dates"
import { requirePermission } from "@/lib/session"
import { getSettings } from "@/lib/settings"

const targetSchema = z.object({
  periodType: z.enum(["month", "quarter", "year"]),
  periodStart: z.string().refine(isISODate, "Choose a date."),
  incomeType: z.enum(["candidate", "employer", "hr_service", "all"]),
  currency: z.string().min(3).max(3),
  targetAmount: z.coerce.number().min(0, "Target cannot be negative.").max(1e12),
  notes: z.string().max(1000).optional().nullable(),
})

export async function saveTarget(input: z.input<typeof targetSchema>) {
  return runAction(async () => {
    const user = await requirePermission("targets:manage")
    const t = targetSchema.parse(input)
    const settings = await getSettings()
    if (!settings.currencies.includes(t.currency)) throw new Error("Currency not enabled")
    const start = t.periodType === "month" ? monthStart(t.periodStart) : t.periodType === "quarter" ? quarterRange(t.periodStart, settings.fyStartMonth).from : fiscalYearStart(t.periodStart, settings.fyStartMonth)
    const values = { periodType: t.periodType, periodStart: start, incomeType: t.incomeType, currency: t.currency, targetAmount: t.targetAmount, notes: t.notes ?? null, updatedBy: user.id, isDemo: settings.dataMode === "demo" }
    await getDb()
      .insert(s.targets)
      .values(values)
      .onConflictDoUpdate({
        target: [s.targets.periodType, s.targets.periodStart, s.targets.incomeType, s.targets.currency],
        set: { targetAmount: t.targetAmount, notes: t.notes ?? null, updatedBy: user.id, updatedAt: new Date() },
      })
    await audit({ userId: user.id, userEmail: user.email, action: "target.save", entity: "target", details: values })
    revalidatePath("/income")
    return true
  })
}

export async function deleteTarget(id: string) {
  return runAction(async () => {
    const user = await requirePermission("targets:manage")
    const tid = z.uuid().parse(id)
    const [old] = await getDb().delete(s.targets).where(eq(s.targets.id, tid)).returning()
    await audit({ userId: user.id, userEmail: user.email, action: "target.delete", entity: "target", entityId: tid, details: old ?? {} })
    revalidatePath("/income")
    return true
  })
}

const incomeRecordSchema=z.object({id:z.uuid().optional(),externalId:z.string().trim().min(1).max(180),incomeDate:z.string().refine(isISODate),incomeType:z.enum(["candidate","employer","hr_service"]),status:z.enum(["proposed","expected","invoiced","partly_paid","paid","cancelled"]),amount:z.coerce.number().positive().max(1e12),currency:z.string().length(3),invoiceDate:z.union([z.literal(""),z.string().refine(isISODate)]),relatedExternalId:z.string().trim().max(180),notes:z.string().trim().max(4000)})

/** Create or edit a recruitment income record. Receipts remain append-only in the import/payment ledger. */
export async function saveIncomeRecord(input:z.input<typeof incomeRecordSchema>){
  return runAction(async()=>{
    const user=await requirePermission("imports:manage");const p=incomeRecordSchema.parse(input);const db=getDb();const settings=await getSettings()
    if(!settings.currencies.includes(p.currency))throw new Error("Choose a currency enabled in Settings.")
    const [dup]=await db.select({id:s.incomeEntries.id}).from(s.incomeEntries).where(and(eq(s.incomeEntries.externalId,p.externalId),p.id?ne(s.incomeEntries.id,p.id):undefined)).limit(1)
    if(dup)throw new Error("This income record ID already exists.")
    const related=p.relatedExternalId?await db.select({id:s.leads.id}).from(s.leads).where(and(eq(s.leads.externalId,p.relatedExternalId),eq(s.leads.leadType,p.incomeType))).limit(1):[]
    const values={externalId:p.externalId,incomeDate:p.incomeDate,incomeType:p.incomeType,status:p.status,amount:p.amount,currency:p.currency,invoiceDate:p.invoiceDate||null,relatedExternalId:p.relatedExternalId||null,relatedLeadId:related[0]?.id??null,notes:p.notes||null}
    if(p.id){
      const [old]=await db.select().from(s.incomeEntries).where(eq(s.incomeEntries.id,p.id));if(!old)throw new Error("Income record not found.")
      const received=await db.select().from(s.incomePayments).where(eq(s.incomePayments.incomeEntryId,p.id));const total=received.reduce((sum,x)=>sum+Number(x.amount),0)
      if(p.amount+0.000001<total)throw new Error("The total amount cannot be less than payments already received.")
      if(received.some(x=>x.currency!==p.currency))throw new Error("Currency cannot change after payments have been recorded.")
      await db.update(s.incomeEntries).set({...values,updatedAt:new Date()}).where(eq(s.incomeEntries.id,p.id))
      await audit({userId:user.id,userEmail:user.email,action:"income.update.manual",entity:"income_entry",entityId:p.id,details:{before:old,after:values}})
    }else{
      const demo=await getSettings();const [created]=await db.insert(s.incomeEntries).values({...values,isDemo:demo.dataMode==="demo",extra:{}}).returning({id:s.incomeEntries.id})
      await audit({userId:user.id,userEmail:user.email,action:"income.create.manual",entity:"income_entry",entityId:created.id,details:values})
    }
    revalidatePath("/income");revalidatePath("/reports")
    return true
  })
}
