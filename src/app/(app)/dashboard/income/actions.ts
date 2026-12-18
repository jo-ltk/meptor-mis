"use server"

import { BusinessRuleError } from "@/lib/business-development/rules"
import { and, eq, ne } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { z } from "zod"
import { requireCurrentOrgId } from "@/db/rls"
import * as s from "@/db/schema"
import { runAction } from "@/lib/api"
import { audit } from "@/lib/audit"
import { fiscalYearStart, isISODate, monthStart, quarterRange, today } from "@/lib/dates"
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
  return runAction(async (tx) => {
    const user = await requirePermission("targets:manage")
    const t = targetSchema.parse(input)
    const organisationId = requireCurrentOrgId()
    const settings = await getSettings(tx)
    if (!settings.currencies.includes(t.currency)) throw new BusinessRuleError("Currency not enabled")
    const start =
      t.periodType === "month"
        ? monthStart(t.periodStart)
        : t.periodType === "quarter"
          ? quarterRange(t.periodStart, settings.fyStartMonth).from
          : fiscalYearStart(t.periodStart, settings.fyStartMonth)
    const values = {
      periodType: t.periodType,
      periodStart: start,
      incomeType: t.incomeType,
      currency: t.currency,
      targetAmount: t.targetAmount,
      notes: t.notes ?? null,
      updatedBy: user.id,
      isDemo: settings.dataMode === "demo",
      organisationId,
    }
    await tx
      .insert(s.targets)
      .values(values)
      .onConflictDoUpdate({
        target: [s.targets.organisationId, s.targets.periodType, s.targets.periodStart, s.targets.incomeType, s.targets.currency],
        set: { targetAmount: t.targetAmount, notes: t.notes ?? null, updatedBy: user.id, updatedAt: new Date() },
      })
    await audit({ userId: user.id, userEmail: user.email, action: "target.save", entity: "target", details: values })
    revalidatePath("/dashboard/income")
    return true
  })
}

export async function deleteTarget(id: string) {
  return runAction(async (tx) => {
    const user = await requirePermission("targets:manage")
    const tid = z.uuid().parse(id)
    const organisationId = requireCurrentOrgId()
    const [old] = await tx
      .delete(s.targets)
      .where(and(eq(s.targets.id, tid), eq(s.targets.organisationId, organisationId)))
      .returning()
    await audit({ userId: user.id, userEmail: user.email, action: "target.delete", entity: "target", entityId: tid, details: old ?? {} })
    revalidatePath("/dashboard/income")
    return true
  })
}

const incomeRecordSchema = z.object({
  id: z.uuid().optional(),
  consultantId: z.string().trim().max(200).optional().nullable(),
  externalId: z.string().trim().min(1).max(180),
  incomeDate: z.string().refine(isISODate),
  incomeType: z.enum(["candidate", "employer", "hr_service"]),
  status: z.enum(["proposed", "expected", "invoiced", "partly_paid", "paid", "cancelled"]),
  amount: z.coerce.number().positive().max(1e12),
  currency: z.string().length(3),
  invoiceDate: z.union([z.literal(""), z.string().refine(isISODate)]),
  relatedExternalId: z.string().trim().max(180),
  notes: z.string().trim().max(4000),
})

/** Create or edit a recruitment income record. Receipts remain append-only in the import/payment ledger. */
export async function saveIncomeRecord(input: z.input<typeof incomeRecordSchema>) {
  return runAction(async (tx) => {
    const user = await requirePermission("imports:manage")
    const p = incomeRecordSchema.parse(input)
    const organisationId = requireCurrentOrgId()
    const db = tx
    const settings = await getSettings(tx)
    if (!settings.currencies.includes(p.currency)) throw new BusinessRuleError("Choose a currency enabled in Settings.")
    const [dup] = await db
      .select({ id: s.incomeEntries.id })
      .from(s.incomeEntries)
      .where(
        and(
          eq(s.incomeEntries.externalId, p.externalId),
          p.id ? ne(s.incomeEntries.id, p.id) : undefined,
          eq(s.incomeEntries.organisationId, organisationId),
        ),
      )
      .limit(1)
    if (dup) throw new BusinessRuleError("This income record ID already exists.")
    const related = p.relatedExternalId
      ? await db
          .select({ id: s.leads.id })
          .from(s.leads)
          .where(
            and(
              eq(s.leads.externalId, p.relatedExternalId),
              eq(s.leads.leadType, p.incomeType),
              eq(s.leads.organisationId, organisationId),
            ),
          )
          .limit(1)
      : []
    // Consultants are real users and are assigned to HR-service income only; candidate and employer income stay separate.
    let consultantId: string | null = null
    if (p.consultantId) {
      if (p.incomeType !== "hr_service") throw new BusinessRuleError("A consultant can only be assigned to HR service income.")
      const [u] = await db.select({ id: s.user.id }).from(s.user).where(eq(s.user.id, p.consultantId)).limit(1)
      if (!u) throw new BusinessRuleError("Choose an existing user as the consultant.")
      consultantId = u.id
    }
    const values = {
      externalId: p.externalId,
      incomeDate: p.incomeDate,
      incomeType: p.incomeType,
      status: p.status,
      amount: p.amount,
      currency: p.currency,
      invoiceDate: p.invoiceDate || null,
      relatedExternalId: p.relatedExternalId || null,
      relatedLeadId: related[0]?.id ?? null,
      notes: p.notes || null,
      consultantId,
    }
    if (p.id) {
      const [old] = await db
        .select()
        .from(s.incomeEntries)
        .where(and(eq(s.incomeEntries.id, p.id), eq(s.incomeEntries.organisationId, organisationId)))
      if (!old) throw new BusinessRuleError("Income record not found.")
      const received = await db.select().from(s.incomePayments).where(eq(s.incomePayments.incomeEntryId, p.id))
      const total = received.reduce((sum, x) => sum + Number(x.amount), 0)
      if (p.amount + 0.000001 < total) throw new BusinessRuleError("The total amount cannot be less than payments already received.")
      if (received.some((x) => x.currency !== p.currency))
        throw new BusinessRuleError("Currency cannot change after payments have been recorded.")
      await db
        .update(s.incomeEntries)
        .set({ ...values, updatedAt: new Date() })
        .where(and(eq(s.incomeEntries.id, p.id), eq(s.incomeEntries.organisationId, organisationId)))
      await audit({
        userId: user.id,
        userEmail: user.email,
        action: "income.update.manual",
        entity: "income_entry",
        entityId: p.id,
        details: { before: old, after: values },
      })
    } else {
      const demo = await getSettings(tx)
      const [created] = await db
        .insert(s.incomeEntries)
        .values({ ...values, organisationId, isDemo: demo.dataMode === "demo", extra: {} })
        .returning({ id: s.incomeEntries.id })
      await audit({
        userId: user.id,
        userEmail: user.email,
        action: "income.create.manual",
        entity: "income_entry",
        entityId: created.id,
        details: values,
      })
    }
    revalidatePath("/dashboard/income")
    revalidatePath("/dashboard/reports")
    return true
  })
}

// ───────────────────────────── manual payments (income is only ever "collected" through payment rows)
const paymentSchema = z.object({
  incomeEntryId: z.uuid("Choose an income record."),
  paymentDate: z.string().refine(isISODate, "Choose the payment date."),
  amount: z.coerce.number().positive("Enter the amount received.").max(1e12),
  reference: z.string().trim().max(180).optional().nullable(),
})

/**
 * Records money actually received against an income record. The payment is appended to the same ledger imports use
 * (collected income is always the sum of these rows by payment date). It can neither be dated in the future nor exceed
 * the amount still due; the record's status follows the received total.
 */
export async function recordIncomePayment(input: z.input<typeof paymentSchema>) {
  return runAction(async (tx) => {
    const user = await requirePermission("imports:manage")
    const p = paymentSchema.parse(input)
    const organisationId = requireCurrentOrgId()
    const settings = await getSettings(tx)
    if (p.paymentDate > today(settings.timeZone))
      throw new BusinessRuleError("The payment date cannot be in the future. Collected income is counted on actual payment dates.")
    const [entry] = await tx
      .select()
      .from(s.incomeEntries)
      .where(and(eq(s.incomeEntries.id, p.incomeEntryId), eq(s.incomeEntries.organisationId, organisationId)))
      .for("update")
    if (!entry) throw new BusinessRuleError("Income record not found.")
    if (p.paymentDate < entry.incomeDate)
      throw new BusinessRuleError(`The payment date cannot be before the income record's date (${entry.incomeDate}). Check the year.`)
    if (entry.status === "cancelled")
      throw new BusinessRuleError("This income record is cancelled. Change its status before recording a payment.")
    const received = await tx.select().from(s.incomePayments).where(eq(s.incomePayments.incomeEntryId, entry.id))
    const receivedCents = received.reduce((a, x) => a + Math.round(Number(x.amount) * 100), 0)
    const cents = Math.round(p.amount * 100)
    const dueCents = Math.round(Number(entry.amount) * 100) - receivedCents
    if (cents > dueCents)
      throw new BusinessRuleError(
        `This is more than the amount still due (${(Math.max(dueCents, 0) / 100).toFixed(2)} ${entry.currency}). Raise the record's total first if the amount really is higher.`,
      )
    const reference = p.reference?.trim() || null
    const status = receivedCents + cents >= Math.round(Number(entry.amount) * 100) ? "paid" : "partly_paid"
    await tx.insert(s.incomePayments).values({
      organisationId,
      incomeEntryId: entry.id,
      paymentDate: p.paymentDate,
      amount: p.amount,
      currency: entry.currency,
      reference,
      // Manual entries get their own key: two real payments of the same amount on one day are both kept.
      dedupeKey: `manual|${crypto.randomUUID()}`,
    })
    await tx.update(s.incomeEntries).set({ status, updatedAt: new Date() }).where(eq(s.incomeEntries.id, entry.id))
    await audit(
      {
        userId: user.id,
        userEmail: user.email,
        action: "income.payment.manual",
        entity: "income_entry",
        entityId: entry.id,
        details: {
          paymentDate: p.paymentDate,
          amount: p.amount,
          currency: entry.currency,
          reference,
          statusBefore: entry.status,
          statusAfter: status,
        },
      },
      tx,
    )
    revalidatePath("/dashboard/income")
    revalidatePath("/dashboard/weekly")
    revalidatePath("/dashboard/monthly")
    revalidatePath("/dashboard", "layout")
    return true
  })
}

// ───────────────────────────── target reasons and suggestions
const reasonSchema = z.object({
  id: z.uuid(),
  shortfallReason: z.string().trim().max(2000, "Keep the reason under 2000 characters."),
  improvementSuggestion: z.string().trim().max(2000, "Keep the suggestion under 2000 characters."),
})

/** Reason for not achieving a target and the suggested way past the barrier. Typed by a person; never generated. */
export async function saveTargetReasons(input: z.input<typeof reasonSchema>) {
  return runAction(async (tx) => {
    const user = await requirePermission("targets:manage")
    const p = reasonSchema.parse(input)
    const organisationId = requireCurrentOrgId()
    const [old] = await tx
      .select()
      .from(s.targets)
      .where(and(eq(s.targets.id, p.id), eq(s.targets.organisationId, organisationId)))
    if (!old) throw new BusinessRuleError("Target not found.")
    await tx
      .update(s.targets)
      .set({
        shortfallReason: p.shortfallReason || null,
        improvementSuggestion: p.improvementSuggestion || null,
        updatedBy: user.id,
        updatedAt: new Date(),
      })
      .where(and(eq(s.targets.id, p.id), eq(s.targets.organisationId, organisationId)))
    await audit(
      {
        userId: user.id,
        userEmail: user.email,
        action: "target.reasons.save",
        entity: "target",
        entityId: p.id,
        details: {
          before: { reason: old.shortfallReason, suggestion: old.improvementSuggestion },
          after: { reason: p.shortfallReason || null, suggestion: p.improvementSuggestion || null },
        },
      },
      tx,
    )
    revalidatePath("/dashboard/income")
    revalidatePath("/dashboard/monthly")
    revalidatePath("/dashboard/weekly")
    return true
  })
}

// ───────────────────────────── consultant budget, feedback and suggestions
const consultantSchema = z.object({
  consultantId: z.string().trim().min(1, "Choose a consultant."),
  periodStart: z.string().refine(isISODate, "Choose the month."),
  currency: z.string().length(3),
  budgetAmount: z
    .union([z.literal(""), z.coerce.number().min(0, "Budget cannot be negative.").max(1e12)])
    .optional()
    .nullable(),
  feedback: z.string().trim().max(4000, "Keep the feedback under 4000 characters."),
  improvementSuggestions: z.string().trim().max(4000, "Keep the suggestions under 4000 characters."),
})

/** One row per consultant, month and currency. The budget is whatever a manager enters (empty = not set); nothing is calculated. */
export async function saveConsultantBudget(input: z.input<typeof consultantSchema>) {
  return runAction(async (tx) => {
    const user = await requirePermission("targets:manage")
    const p = consultantSchema.parse(input)
    const organisationId = requireCurrentOrgId()
    const settings = await getSettings(tx)
    if (!settings.currencies.includes(p.currency)) throw new BusinessRuleError("Currency not enabled")
    const [consultant] = await tx.select({ id: s.user.id, name: s.user.name }).from(s.user).where(eq(s.user.id, p.consultantId)).limit(1)
    if (!consultant) throw new BusinessRuleError("Choose an existing user as the consultant.")
    const budget = p.budgetAmount === "" || p.budgetAmount === null || p.budgetAmount === undefined ? null : Number(p.budgetAmount)
    if (budget === null && !p.feedback && !p.improvementSuggestions)
      throw new BusinessRuleError("Enter a budget, feedback or a suggestion.")
    const values = {
      organisationId,
      consultantId: consultant.id,
      periodStart: monthStart(p.periodStart),
      currency: p.currency,
      budgetAmount: budget,
      feedback: p.feedback || null,
      improvementSuggestions: p.improvementSuggestions || null,
      updatedBy: user.id,
      isDemo: settings.dataMode === "demo",
    }
    await tx
      .insert(s.consultantBudgets)
      .values(values)
      .onConflictDoUpdate({
        target: [
          s.consultantBudgets.organisationId,
          s.consultantBudgets.consultantId,
          s.consultantBudgets.periodStart,
          s.consultantBudgets.currency,
        ],
        set: {
          budgetAmount: budget,
          feedback: values.feedback,
          improvementSuggestions: values.improvementSuggestions,
          updatedBy: user.id,
          updatedAt: new Date(),
        },
      })
    await audit(
      {
        userId: user.id,
        userEmail: user.email,
        action: "consultant.budget.save",
        entity: "consultant_budget",
        details: { ...values, consultant: consultant.name },
      },
      tx,
    )
    revalidatePath("/dashboard/income")
    revalidatePath("/dashboard/monthly")
    return true
  })
}

export async function deleteConsultantBudget(id: string) {
  return runAction(async (tx) => {
    const user = await requirePermission("targets:manage")
    const bid = z.uuid().parse(id)
    const organisationId = requireCurrentOrgId()
    const [old] = await tx
      .delete(s.consultantBudgets)
      .where(and(eq(s.consultantBudgets.id, bid), eq(s.consultantBudgets.organisationId, organisationId)))
      .returning()
    await audit(
      {
        userId: user.id,
        userEmail: user.email,
        action: "consultant.budget.delete",
        entity: "consultant_budget",
        entityId: bid,
        details: old ?? {},
      },
      tx,
    )
    revalidatePath("/dashboard/income")
    revalidatePath("/dashboard/monthly")
    return true
  })
}
