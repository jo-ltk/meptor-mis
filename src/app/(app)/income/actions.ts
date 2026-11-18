"use server"

import { eq } from "drizzle-orm"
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
