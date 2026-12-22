"use server"

import { BusinessRuleError } from "@/lib/business-development/rules"
import { and, eq } from "drizzle-orm"
import { revalidateFigures } from "@/lib/revalidate-figures"
import { z } from "zod"
import { requireCurrentOrgId } from "@/db/rls"
import * as s from "@/db/schema"
import { runAction, runCreateAction } from "@/lib/api"
import { audit } from "@/lib/audit"
import { isISODate, monthStart } from "@/lib/dates"
import { MONEY_DECIMALS_MESSAGE } from "@/lib/money-input"
import { requirePermission } from "@/lib/session"
import { getSettings } from "@/lib/settings"

const PATHS = { google: "/dashboard/google-ads", meta: "/dashboard/meta-ads" } as const

const spendSchema = z.object({
  platform: z.enum(["google", "meta"]),
  periodStart: z.string().refine(isISODate, "Choose the month."),
  amount: z.coerce
    .number()
    .min(0, "Spend cannot be negative.")
    .max(1e12, "That amount is too large.")
    .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, MONEY_DECIMALS_MESSAGE),
  notes: z.string().trim().max(500, "Keep the note under 500 characters.").optional().default(""),
})

/** Saves the spend of one platform for one month in the base currency (entering the same month again replaces it). */
export async function saveAdSpend(input: z.input<typeof spendSchema>) {
  // An upsert per platform and month: safe to repeat.
  return runCreateAction("ad-spend", async (tx) => {
    const user = await requirePermission("targets:manage")
    const p = spendSchema.parse(input)
    const organisationId = requireCurrentOrgId()
    const settings = await getSettings(tx)
    const values = {
      organisationId,
      platform: p.platform,
      periodStart: monthStart(p.periodStart),
      currency: settings.baseCurrency,
      amount: p.amount,
      notes: p.notes || null,
      updatedBy: user.id,
    }
    await tx
      .insert(s.adSpend)
      .values(values)
      .onConflictDoUpdate({
        target: [s.adSpend.organisationId, s.adSpend.platform, s.adSpend.periodStart, s.adSpend.currency],
        set: { amount: values.amount, notes: values.notes, updatedBy: user.id, updatedAt: new Date() },
      })
    await audit({ userId: user.id, userEmail: user.email, action: "ad_spend.save", entity: "ad_spend", details: values }, tx)
    revalidateFigures(PATHS[p.platform])
    return true
  })
}

export async function deleteAdSpend(id: string) {
  return runAction(async (tx) => {
    const user = await requirePermission("targets:manage")
    const sid = z.uuid().parse(id)
    const organisationId = requireCurrentOrgId()
    const [old] = await tx
      .delete(s.adSpend)
      .where(and(eq(s.adSpend.id, sid), eq(s.adSpend.organisationId, organisationId)))
      .returning()
    if (!old) throw new BusinessRuleError("This spend entry no longer exists.")
    await audit(
      {
        userId: user.id,
        userEmail: user.email,
        action: "ad_spend.delete",
        entity: "ad_spend",
        entityId: sid,
        details: { platform: old.platform, periodStart: old.periodStart, amount: old.amount },
      },
      tx,
    )
    revalidateFigures(PATHS[old.platform as keyof typeof PATHS] ?? "/dashboard")
    return true
  })
}
