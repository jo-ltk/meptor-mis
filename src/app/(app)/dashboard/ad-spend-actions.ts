"use server"

import { and, eq } from "drizzle-orm"
import { z } from "zod"
import type { Tx } from "@/db"
import { requireCurrentOrgId } from "@/db/rls"
import * as s from "@/db/schema"
import { readAdsReport } from "@/lib/ads/report"
import { reportRows } from "@/lib/ads/report-file"
import { SPEND_ABOVE_ZERO } from "@/lib/ads/spend-changes"
import { runAction, runCreateAction, runLongAction } from "@/lib/api"
import { audit } from "@/lib/audit"
import { BusinessRuleError } from "@/lib/business-development/rules"
import { isISODate, monthStart } from "@/lib/dates"
import { AD_SPEND_MAX, MONEY_DECIMALS_MESSAGE, moneyTooLarge } from "@/lib/money-input"
import { revalidateFigures } from "@/lib/revalidate-figures"
import { requirePermission } from "@/lib/session"
import { getSettings } from "@/lib/settings"

const PATHS = { google: "/dashboard/google-ads", meta: "/dashboard/meta-ads" } as const
const REPORT_MAX_BYTES = 1.5 * 1024 * 1024

const platform = z.enum(["google", "meta"])
const month = z.object({
  periodStart: z.string().refine(isISODate, "Choose the month."),
  amount: z.coerce
    .number()
    .positive(SPEND_ABOVE_ZERO)
    .max(AD_SPEND_MAX, moneyTooLarge(AD_SPEND_MAX))
    .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, MONEY_DECIMALS_MESSAGE),
})
const spendSchema = month.extend({
  platform,
  notes: z.string().trim().max(500, "Keep the note under 500 characters.").optional().default(""),
})
const reportSchema = z.object({ platform, months: z.array(month).min(1, "There is nothing to save.").max(120) })

/** Months in the base currency; one that is already there is replaced. `notes` left out keeps the note it has. */
async function saveMonths(tx: Tx, platform: "google" | "meta", months: { periodStart: string; amount: number; notes?: string | null }[]) {
  const user = await requirePermission("targets:manage")
  const { baseCurrency: currency } = await getSettings(tx)
  for (const { periodStart, amount, notes } of months) {
    const values = {
      organisationId: requireCurrentOrgId(),
      platform,
      periodStart: monthStart(periodStart),
      currency,
      amount,
      notes,
      updatedBy: user.id,
    }
    await tx
      .insert(s.adSpend)
      .values(values)
      .onConflictDoUpdate({
        target: [s.adSpend.organisationId, s.adSpend.platform, s.adSpend.periodStart, s.adSpend.currency],
        set: { amount, notes, updatedBy: user.id, updatedAt: new Date() },
      })
    await audit({ userId: user.id, userEmail: user.email, action: "ad_spend.save", entity: "ad_spend", details: values }, tx)
  }
  revalidateFigures(PATHS[platform])
  return true
}

/** One month, as typed. An upsert per platform and month: safe to repeat. */
export async function saveAdSpend(input: z.input<typeof spendSchema>) {
  return runCreateAction("ad-spend", async (tx) => {
    const { platform, notes, ...entry } = spendSchema.parse(input)
    return saveMonths(tx, platform, [{ ...entry, notes: notes || null }])
  })
}

/** All months of a report, or none of them. */
export async function saveAdsReport(input: z.input<typeof reportSchema>) {
  return runCreateAction("ad-spend", async (tx) => {
    const { platform, months } = reportSchema.parse(input)
    return saveMonths(tx, platform, months)
  })
}

/** The spend per month in a downloaded report. Nothing is saved, and the file is not kept. */
export async function readAdsReportFile(form: FormData) {
  return runLongAction(async (steps) => {
    const { baseCurrency } = await steps.transaction(async (tx) => {
      await requirePermission("targets:manage")
      return getSettings(tx)
    })
    const of = platform.parse(form.get("platform"))
    const file = form.get("file")
    if (!(file instanceof File) || !file.size) throw new BusinessRuleError("Choose the report file.")
    if (file.size > REPORT_MAX_BYTES)
      throw new BusinessRuleError("This file is larger than 1.5 MB. Download the report by month, without other columns.")
    const rows = await reportRows(file.name, new Uint8Array(await file.arrayBuffer()))
    const result = readAdsReport(rows, of, baseCurrency)
    if (!result.ok) throw new BusinessRuleError(result.error)
    return result.months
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
