"use server"

import { BusinessRuleError, CHANGED_SINCE_OPENED } from "@/lib/business-development/rules"
import { and, eq, ne } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { z } from "zod"
import { requireCurrentOrgId } from "@/db/rls"
import * as s from "@/db/schema"
import { runAction, runCreateAction } from "@/lib/api"
import { audit } from "@/lib/audit"
import { submissionRecordId } from "@/lib/submission-id"
import { fiscalYearStart, formatDate, isISODate, monthStart, quarterRange, today } from "@/lib/dates"
import { requirePermission } from "@/lib/session"
import { MONEY_MAX, moneyTooLarge } from "@/lib/money-input"
import { getSettings } from "@/lib/settings"
import { EntryFieldError, incomeRecordSchema, parseEntry, paymentSchema, targetSchema } from "@/lib/entry-validation"
import { entryTimer } from "@/lib/entry-timing"
import { inTurn } from "@/lib/in-turn"
import { openIncome } from "./income-rows"

/** Every page whose figures move when income/targets change. Page-level only: a layout revalidation re-rendered the whole shell (slow save). */
function revalidateIncomePages() {
  for (const path of [
    "/dashboard/income",
    "/dashboard/weekly",
    "/dashboard/monthly",
    "/dashboard/reports",
    "/dashboard",
    "/dashboard/admin/audit",
  ])
    revalidatePath(path)
}

export async function saveTarget(input: z.input<typeof targetSchema>) {
  const timer = entryTimer("target")
  // Creating is an upsert and editing writes the same values: both are safe to repeat.
  return runCreateAction("target", async (tx) => {
    const user = await requirePermission("targets:manage")
    const t = parseEntry(targetSchema, input)
    const organisationId = requireCurrentOrgId()
    const settings = await getSettings(tx)
    if (!settings.currencies.includes(t.currency))
      throw new EntryFieldError("Choose a currency enabled in Settings.", { currency: "Choose a currency enabled in Settings." })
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
      notes: t.notes || null,
      updatedBy: user.id,
      isDemo: settings.dataMode === "demo",
      organisationId,
    }
    let savedId = t.id
    if (t.id) {
      // Edit in place: the period, income type or currency may change, so this cannot be the upsert below.
      const [old] = await tx
        .select()
        .from(s.targets)
        .where(and(eq(s.targets.id, t.id), eq(s.targets.organisationId, organisationId)))
      if (!old) throw new BusinessRuleError("This target no longer exists. Refresh the page and try again.")
      const [clash] = await tx
        .select({ id: s.targets.id })
        .from(s.targets)
        .where(
          and(
            eq(s.targets.organisationId, organisationId),
            eq(s.targets.periodType, values.periodType),
            eq(s.targets.periodStart, values.periodStart),
            eq(s.targets.incomeType, values.incomeType),
            eq(s.targets.currency, values.currency),
            ne(s.targets.id, t.id),
          ),
        )
        .limit(1)
      if (clash) {
        const message = "Another target already covers this period, income type and currency. Edit or delete that one instead."
        throw new EntryFieldError(message, { periodStart: message })
      }
      await tx
        .update(s.targets)
        .set({
          periodType: values.periodType,
          periodStart: values.periodStart,
          incomeType: values.incomeType,
          currency: values.currency,
          targetAmount: values.targetAmount,
          notes: values.notes,
          updatedBy: user.id,
          updatedAt: new Date(),
        })
        .where(and(eq(s.targets.id, t.id), eq(s.targets.organisationId, organisationId)))
      await audit(
        {
          userId: user.id,
          userEmail: user.email,
          action: "target.update",
          entity: "target",
          entityId: t.id,
          details: {
            before: {
              periodType: old.periodType,
              periodStart: old.periodStart,
              incomeType: old.incomeType,
              currency: old.currency,
              targetAmount: old.targetAmount,
              notes: old.notes,
            },
            after: values,
          },
        },
        tx,
      )
    } else {
      const [saved] = await tx
        .insert(s.targets)
        .values(values)
        .onConflictDoUpdate({
          target: [s.targets.organisationId, s.targets.periodType, s.targets.periodStart, s.targets.incomeType, s.targets.currency],
          set: { targetAmount: t.targetAmount, notes: values.notes, updatedBy: user.id, updatedAt: new Date() },
        })
        .returning({ id: s.targets.id })
      // Audit inside the save transaction (without tx it re-resolves the organisation: an extra round trip,
      // and a second chance to fail after the record itself was written).
      savedId = saved?.id
      await audit(
        { userId: user.id, userEmail: user.email, action: "target.save", entity: "target", entityId: saved?.id, details: values },
        tx,
      )
    }
    revalidateIncomePages()
    timer.done("saved")
    // The client shows the saved row at once and reconciles when the refreshed page data matches it.
    return { id: savedId, periodStart: start }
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
    // Nothing deleted (already gone, or not this organisation's): say so instead of a false "deleted".
    if (!old) throw new BusinessRuleError("This target was already deleted or no longer exists. Refresh the page.")
    await audit({ userId: user.id, userEmail: user.email, action: "target.delete", entity: "target", entityId: tid, details: old }, tx)
    revalidateIncomePages()
    return true
  })
}

/** The record as the edit form showed it when it was opened. Without it nothing is checked. */
const incomeEditSchema = incomeRecordSchema.extend({
  seen: z
    .object({
      externalId: z.string(),
      incomeDate: z.string(),
      incomeType: z.string(),
      status: z.string(),
      amount: z.number(),
      currency: z.string(),
      invoiceDate: z.string().nullable(),
      consultantId: z.string().nullable(),
      notes: z.string().nullable(),
    })
    .optional(),
})
type SeenIncome = NonNullable<z.output<typeof incomeEditSchema>["seen"]>
/** Spaces are tidied on save, so they are no difference. */
const sameIncome = (a: SeenIncome, b: SeenIncome) => {
  const key = (x: SeenIncome) =>
    [x.externalId, x.incomeDate, x.incomeType, x.status, Math.round(x.amount * 100), x.currency, x.invoiceDate, x.consultantId, x.notes].map((v) =>
      String(v ?? "").replace(/\s+/g, " ").trim(),
    )
  const other = key(b)
  return key(a).every((v, i) => v === other[i])
}

/** Create or edit a recruitment income record. Receipts remain append-only in the import/payment ledger. */
export async function saveIncomeRecord(input: z.input<typeof incomeEditSchema>) {
  const timer = entryTimer("income")
  return runCreateAction(input?.id || input?.submissionKey, async (tx) => {
    const user = await requirePermission("imports:manage")
    const p = parseEntry(incomeEditSchema, input)
    const organisationId = requireCurrentOrgId()
    const db = tx
    const submissionId = p.id ? null : submissionRecordId(organisationId, user.id, p.submissionKey)
    if (submissionId) {
      const [saved] = await db
        .select({ id: s.incomeEntries.id })
        .from(s.incomeEntries)
        .where(and(eq(s.incomeEntries.id, submissionId), eq(s.incomeEntries.organisationId, organisationId)))
      if (saved) return saved
    }
    const settings = await getSettings(tx)
    if (!settings.currencies.includes(p.currency))
      throw new EntryFieldError("Choose a currency enabled in Settings.", { currency: "Choose a currency enabled in Settings." })
    if (p.consultantId && p.incomeType !== "hr_service")
      throw new EntryFieldError("A consultant can only be assigned to HR service income.", {
        consultantId: "A consultant can only be assigned to HR service income.",
      })
    // Independent validation reads together instead of one after another. The consultant must belong to
    // THIS organisation: existence alone let a user id from another organisation be assigned.
    const [[dup], related, consultantRows] = await inTurn(
      () => db
        .select({ id: s.incomeEntries.id })
        .from(s.incomeEntries)
        .where(
          and(
            eq(s.incomeEntries.externalId, p.externalId),
            p.id ? ne(s.incomeEntries.id, p.id) : undefined,
            eq(s.incomeEntries.organisationId, organisationId),
          ),
        )
        .limit(1),
      () => p.relatedExternalId
        ? db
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
        : Promise.resolve([]),
      () => p.consultantId
        ? db
            .select({ id: s.user.id })
            .from(s.user)
            .innerJoin(s.organisationMembers, eq(s.organisationMembers.userId, s.user.id))
            .where(and(eq(s.user.id, p.consultantId), eq(s.organisationMembers.organisationId, organisationId)))
            .limit(1)
        : Promise.resolve([]),
    )
    if (dup) throw new EntryFieldError("This income record ID already exists.", { externalId: "This income record ID already exists." })
    // Consultants are real users and are assigned to HR-service income only; candidate and employer income stay separate.
    let consultantId: string | null = null
    if (p.consultantId) {
      if (!consultantRows[0])
        throw new EntryFieldError("Choose an existing user as the consultant.", {
          consultantId: "Choose an existing user as the consultant.",
        })
      consultantId = consultantRows[0].id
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
    let savedId = p.id
    let receivedCents = 0
    if (p.id) {
      const [old] = await db
        .select()
        .from(s.incomeEntries)
        .where(and(eq(s.incomeEntries.id, p.id), eq(s.incomeEntries.organisationId, organisationId)))
        // Locked before the payments are read: a payment being recorded right now must be counted, not added a second time.
        .for("update")
      if (!old) throw new BusinessRuleError("Income record not found.")
      if (p.seen) {
        // An imported record without an ID is shown with the start of its own id.
        const now = { ...old, externalId: old.externalId ?? old.id.slice(0, 8), amount: Number(old.amount) }
        // The same save sent again finds its own values stored: that is no conflict.
        if (!sameIncome(p.seen, now) && !sameIncome(values, now)) throw new BusinessRuleError(CHANGED_SINCE_OPENED)
      }
      const received = await db.select().from(s.incomePayments).where(eq(s.incomePayments.incomeEntryId, p.id))
      const total = received.reduce((sum, x) => sum + Number(x.amount), 0)
      receivedCents = Math.round(total * 100)
      if (p.amount + 0.000001 < total)
        throw new EntryFieldError("The total amount cannot be less than payments already received.", {
          amount: "The total amount cannot be less than payments already received.",
        })
      if (received.some((x) => x.currency !== p.currency))
        throw new EntryFieldError("Currency cannot change after payments have been recorded.", {
          currency: "Currency cannot change after payments have been recorded.",
        })
      await db
        .update(s.incomeEntries)
        .set({ ...values, updatedAt: new Date() })
        .where(and(eq(s.incomeEntries.id, p.id), eq(s.incomeEntries.organisationId, organisationId)))
      await audit(
        {
          userId: user.id,
          userEmail: user.email,
          action: "income.update.manual",
          entity: "income_entry",
          entityId: p.id,
          details: { before: old, after: values },
        },
        tx,
      )
    } else {
      // settings was already read above; this used to read it a second time on every create.
      const [created] = await db
        .insert(s.incomeEntries)
        .values({ ...values, ...(submissionId ? { id: submissionId } : {}), organisationId, isDemo: settings.dataMode === "demo", extra: {} })
        .onConflictDoNothing({ target: s.incomeEntries.id })
        .returning({ id: s.incomeEntries.id })
      // The first send of this form committed between the check above and this insert.
      if (!created) return { id: submissionId! }
      savedId = created.id
      await audit(
        {
          userId: user.id,
          userEmail: user.email,
          action: "income.create.manual",
          entity: "income_entry",
          entityId: created.id,
          details: values,
        },
        tx,
      )
    }
    // Status "Paid" must mean money received: collected/outstanding are computed from payment
    // rows only, so a Paid record with no payment showed Collected ₹0 / Outstanding = full
    // amount (daily test 2026-12-22). Record the remainder as a payment in the same save.
    if (p.status === "partly_paid" && receivedCents <= 0) {
      const message = "Partly paid needs a recorded payment. Save as Invoiced, then use Record payment for the amount received."
      throw new EntryFieldError(message, { status: message })
    }
    if (p.status === "paid" && savedId) {
      const remainderCents = Math.round(p.amount * 100) - receivedCents
      if (remainderCents > 0) {
        const todayDate = today(settings.timeZone)
        const wanted = p.invoiceDate && p.invoiceDate >= p.incomeDate ? p.invoiceDate : p.incomeDate
        await db
          .insert(s.incomePayments)
          .values({
            organisationId,
            incomeEntryId: savedId,
            paymentDate: wanted > todayDate ? todayDate : wanted,
            amount: remainderCents / 100,
            currency: p.currency,
            reference: "Marked paid",
            dedupeKey: `paid-status|${savedId}|${Math.round(p.amount * 100)}`,
          })
          .onConflictDoNothing()
      }
    }
    revalidateIncomePages()
    timer.done("saved")
    // The client shows the saved row at once and reconciles when the refreshed page data matches it.
    return { id: savedId }
  })
}

// ───────────────────────────── manual payments (income is only ever "collected" through payment rows)
/**
 * Records money actually received against an income record. The payment is appended to the same ledger imports use
 * (collected income is always the sum of these rows by payment date). It can neither be dated in the future nor exceed
 * the amount still due; the record's status follows the received total.
 */
const day = z.string().refine(isISODate)
const openIncomeInput = z.object({
  types: z.array(z.enum(["candidate", "employer", "hr_service"])).min(1),
  search: z.string().trim().max(200),
  basis: z.object({ range: z.object({ from: day, to: day }), asOf: day }),
})
/** Income still to be paid, found by its ID or by who it is for. */
export async function findOpenIncome(input: z.input<typeof openIncomeInput>) {
  return runAction(async (tx) => {
    await requirePermission("imports:manage")
    const isDemo = (await getSettings(tx)).dataMode === "demo"
    return (await openIncome(tx, { ...openIncomeInput.parse(input), organisationId: requireCurrentOrgId(), isDemo })).entries
  })
}

export async function recordIncomePayment(input: z.input<typeof paymentSchema>) {
  const timer = entryTimer("income-payment")
  return runCreateAction(input?.submissionKey, async (tx) => {
    const user = await requirePermission("imports:manage")
    const p = parseEntry(paymentSchema, input)
    const organisationId = requireCurrentOrgId()
    const settings = await getSettings(tx)
    if (p.paymentDate > today(settings.timeZone))
      throw new EntryFieldError("The payment date cannot be in the future. Collected income is counted on actual payment dates.", {
        paymentDate: "The payment date cannot be in the future.",
      })
    const [entry] = await tx
      .select()
      .from(s.incomeEntries)
      .where(and(eq(s.incomeEntries.id, p.incomeEntryId), eq(s.incomeEntries.organisationId, organisationId)))
      .for("update")
    if (!entry) throw new BusinessRuleError("Income record not found.")
    // Retry of a save that already went through (slow first attempt, Save pressed again): the entry row lock above
    // serialises both attempts, so the second one sees the first payment and records nothing new.
    const dedupeKey = `manual|${p.submissionKey ?? crypto.randomUUID()}`
    if (p.submissionKey) {
      const [already] = await tx
        .select({ id: s.incomePayments.id })
        .from(s.incomePayments)
        .where(and(eq(s.incomePayments.incomeEntryId, entry.id), eq(s.incomePayments.dedupeKey, dedupeKey)))
      if (already) {
        timer.done("retry")
        return true
      }
    }
    if (p.paymentDate < entry.incomeDate)
      throw new EntryFieldError(`The payment date cannot be before the income record's date (${formatDate(entry.incomeDate)}). Check the year.`, {
        paymentDate: `The payment date cannot be before the income record's date (${formatDate(entry.incomeDate)}). Check the year.`,
      })
    if (entry.status === "cancelled")
      throw new BusinessRuleError("This income record is cancelled. Change its status before recording a payment.")
    const received = await tx
      .select({ amount: s.incomePayments.amount })
      .from(s.incomePayments)
      .where(eq(s.incomePayments.incomeEntryId, entry.id))
    const receivedCents = received.reduce((a, x) => a + Math.round(Number(x.amount) * 100), 0)
    const cents = Math.round(p.amount * 100)
    const dueCents = Math.round(Number(entry.amount) * 100) - receivedCents
    if (cents > dueCents) {
      const message = `This is more than the amount still due (${(Math.max(dueCents, 0) / 100).toFixed(2)} ${entry.currency}). Raise the record's total first if the amount really is higher.`
      throw new EntryFieldError(message, { amount: message })
    }
    const reference = p.reference?.trim() || null
    const status = receivedCents + cents >= Math.round(Number(entry.amount) * 100) ? "paid" : "partly_paid"
    await tx.insert(s.incomePayments).values({
      organisationId,
      incomeEntryId: entry.id,
      paymentDate: p.paymentDate,
      amount: p.amount,
      currency: entry.currency,
      reference,
      // Manual entries get their own key per dialog: two real payments of the same amount on one day are both kept.
      dedupeKey,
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
    revalidateIncomePages()
    timer.done("saved")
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
    const p = parseEntry(reasonSchema, input)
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
    revalidateIncomePages()
    return true
  })
}

// ───────────────────────────── consultant budget, feedback and suggestions
const consultantSchema = z.object({
  consultantId: z.string().trim().min(1, "Choose a consultant."),
  periodStart: z.string().refine(isISODate, "Choose the month."),
  currency: z.string().length(3),
  budgetAmount: z
    .union([z.literal(""), z.coerce.number().min(0, "Budget cannot be negative.").max(MONEY_MAX, moneyTooLarge())])
    .optional()
    .nullable(),
  feedback: z.string().trim().max(4000, "Keep the feedback under 4000 characters."),
  improvementSuggestions: z.string().trim().max(4000, "Keep the suggestions under 4000 characters."),
})

/** One row per consultant, month and currency. The budget is whatever a manager enters (empty = not set); nothing is calculated. */
export async function saveConsultantBudget(input: z.input<typeof consultantSchema>) {
  return runAction(async (tx) => {
    const user = await requirePermission("targets:manage")
    const p = parseEntry(consultantSchema, input)
    const organisationId = requireCurrentOrgId()
    const settings = await getSettings(tx)
    if (!settings.currencies.includes(p.currency))
      throw new EntryFieldError("Choose a currency enabled in Settings.", { currency: "Choose a currency enabled in Settings." })
    const [consultant] = await tx
      .select({ id: s.user.id, name: s.user.name })
      .from(s.user)
      .innerJoin(s.organisationMembers, eq(s.organisationMembers.userId, s.user.id))
      .where(and(eq(s.user.id, p.consultantId), eq(s.organisationMembers.organisationId, organisationId)))
      .limit(1)
    if (!consultant)
      throw new EntryFieldError("Choose an existing user as the consultant.", {
        consultantId: "Choose an existing user as the consultant.",
      })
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
    revalidateIncomePages()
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
    revalidateIncomePages()
    return true
  })
}

/**
 * Delete an income record. income_entries has no archived_at column, so there is no soft-archive
 * state to move it to: this is a hard delete (its payment rows cascade with it), gated on
 * records:archive (administrators only, like archiving a lead) and audited with a full snapshot
 * of the record and its payments, so the audit log keeps exactly what was removed.
 */
export async function deleteIncomeRecord(id: string) {
  return runAction(async (tx) => {
    const user = await requirePermission("records:archive")
    const entryId = z.uuid().parse(id)
    const organisationId = requireCurrentOrgId()
    const [old] = await tx
      .select()
      .from(s.incomeEntries)
      .where(and(eq(s.incomeEntries.id, entryId), eq(s.incomeEntries.organisationId, organisationId)))
      .for("update")
    if (!old) throw new BusinessRuleError("This income record was already deleted or no longer exists. Refresh the page.")
    const payments = await tx.select().from(s.incomePayments).where(eq(s.incomePayments.incomeEntryId, entryId))
    await tx.delete(s.incomeEntries).where(and(eq(s.incomeEntries.id, entryId), eq(s.incomeEntries.organisationId, organisationId)))
    await audit(
      {
        userId: user.id,
        userEmail: user.email,
        action: "income.delete.manual",
        entity: "income_entry",
        entityId: entryId,
        details: { deleted: old, payments },
      },
      tx,
    )
    revalidateIncomePages()
    return true
  })
}
