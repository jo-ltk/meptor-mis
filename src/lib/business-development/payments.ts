/** Business Development: payments, allocations and reversals. Public entry point remains ./service (barrel). */
import "server-only"
import { and, asc, count, desc, eq, ilike, inArray, or, sql } from "drizzle-orm"
import type { Tx } from "@/db"
import { getCurrentOrgId, getUserDb } from "@/db/rls"
import { together } from "@/db/together"
import { z } from "zod"
import * as s from "@/db/schema"
import { finishKeysetPage, keysetPredicate, parseDirCursor, queryDescending } from "@/lib/pagination"
import { BusinessRuleError, PAYMENT_METHODS, normalisePaymentMethod, parseMinorAmount, validateAllocation } from "./rules"
import {
  isoToday,
  currencyCode,
  clean,
  isoDate,
  audit,
  bd,
  bdRead,
  requirePermission,
  finance,
  PAGE_SIZE,
  EXPORT_LIMIT,
  companyCols,
  invoiceCols,
  paymentCols,
  type CompanyRow,
  type PaymentRow,
  notArchived,
  notArchivedSql,
  assertActive,
  insertBdRow,
  likePat,
} from "./shared"
import { inTurn } from "@/lib/in-turn"
import { submissionRecordId } from "@/lib/submission-id"

const paymentInput = z.object({
  companyId: z.uuid(),
  paymentDate: isoDate,
  amount: z.string().min(1).max(32),
  currency: z.string().regex(/^[A-Za-z]{3}$/),
  method: z.string().max(80).optional(),
  reference: z.string().max(120).optional(),
  notes: z.string().max(4000).optional(),
  idempotencyKey: z.string().trim().min(1).max(100),
  allocations: z.array(z.object({ invoiceId: z.uuid(), amount: z.string().min(1).max(32) })).max(20),
})

async function netAllocated(tx: Tx, field: "payment" | "invoice", id: string, before?: string) {
  const condition = field === "payment" ? eq(s.bdPaymentAllocations.paymentId, id) : eq(s.bdPaymentAllocations.invoiceId, id)
  const rows = await tx
    .select({
      id: s.bdPaymentAllocations.id,
      amount: s.bdPaymentAllocations.amountMinor,
      reversal: s.bdPaymentAllocations.reversesAllocationId,
      createdAt: s.bdPaymentAllocations.createdAt,
    })
    .from(s.bdPaymentAllocations)
    .innerJoin(s.bdPayments, eq(s.bdPayments.id, s.bdPaymentAllocations.paymentId))
    .innerJoin(s.bdInvoices, eq(s.bdInvoices.id, s.bdPaymentAllocations.invoiceId))
    .where(and(condition, notArchived(s.bdPayments.archivedAt), notArchived(s.bdInvoices.archivedAt)))
  const cutoff = before ? new Date(`${before}T23:59:59.999+05:30`).getTime() : Infinity
  const visible = rows.filter((r) => new Date(r.createdAt).getTime() <= cutoff)
  return visible.reduce((sum, r) => sum + (r.reversal ? -r.amount : r.amount), 0)
}

async function _recordPayment(input: {
  companyId: string
  paymentDate: string
  amount: string
  currency: string
  method?: string
  reference?: string
  notes?: string
  idempotencyKey: string
  allocations: { invoiceId: string; amount: string }[]
}) {
  const me = await finance()
  input = paymentInput.parse(input)
  const amountMinor = parseMinorAmount(input.amount)
  const currency = currencyCode(input.currency)
  const idempotencyKey = input.idempotencyKey.trim().slice(0, 100)
  if (!idempotencyKey) throw new BusinessRuleError("Payment submission key is required.")
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.paymentDate)) throw new BusinessRuleError("Choose a valid payment date.")
  if (input.paymentDate > isoToday()) throw new BusinessRuleError("The payment received date cannot be in the future.")
  const method = input.method?.trim() ? normalisePaymentMethod(input.method) : null
  if (input.method?.trim() && !method) throw new BusinessRuleError(`Choose a payment method: ${PAYMENT_METHODS.join(", ")}.`)
  const allocations = input.allocations
    .filter((a) => a.invoiceId)
    .map((a) => ({ invoiceId: a.invoiceId, amountMinor: parseMinorAmount(a.amount) }))
  const allocatedTotal = allocations.reduce((sum, a) => sum + a.amountMinor, 0)
  if (allocatedTotal > amountMinor) throw new BusinessRuleError("The invoices add up to more than the payment.")
  const db = getUserDb()
  return db.transaction(async (tx) => {
    const [old] = await tx.select(paymentCols).from(s.bdPayments).where(eq(s.bdPayments.idempotencyKey, idempotencyKey))
    if (old) {
      const priorAllocations = await tx
        .select({ invoiceId: s.bdPaymentAllocations.invoiceId, amountMinor: s.bdPaymentAllocations.amountMinor })
        .from(s.bdPaymentAllocations)
        .where(eq(s.bdPaymentAllocations.paymentId, old.id))
        .orderBy(asc(s.bdPaymentAllocations.invoiceId), asc(s.bdPaymentAllocations.amountMinor))
      const requestedAllocations = allocations
        .map((x) => x)
        .sort((a, b) => a.invoiceId.localeCompare(b.invoiceId) || a.amountMinor - b.amountMinor)
      const sameAllocations =
        priorAllocations.length === requestedAllocations.length &&
        priorAllocations.every(
          (x, i) => x.invoiceId === requestedAllocations[i].invoiceId && x.amountMinor === requestedAllocations[i].amountMinor,
        )
      const sameSubmission =
        old.recordedBy === me.id &&
        old.companyId === input.companyId &&
        old.paymentDate === input.paymentDate &&
        old.amountMinor === amountMinor &&
        old.currency === currency &&
        (normalisePaymentMethod(old.method) ?? old.method) === method &&
        old.reference === (clean(input.reference, 120) ?? null) &&
        old.notes === (clean(input.notes) ?? null) &&
        sameAllocations
      if (!sameSubmission) throw new BusinessRuleError("This payment submission key was already used for a different payment.")
      return old
    }
    const [company] = await tx.select(companyCols).from(s.bdCompanies).where(eq(s.bdCompanies.id, input.companyId)).for("update")
    if (!company) throw new BusinessRuleError("Company not found.")
    await assertActive("company", company.id)
    const payment = await insertBdRow(tx, s.bdPayments, paymentCols, {
      organisationId: getCurrentOrgId()!,
      companyId: company.id,
      paymentDate: input.paymentDate,
      amountMinor,
      currency,
      method,
      reference: clean(input.reference, 120),
      notes: clean(input.notes),
      idempotencyKey,
      recordedBy: me.id,
    })
    for (const allocation of allocations) {
      const [invoice] = await tx.select(invoiceCols).from(s.bdInvoices).where(eq(s.bdInvoices.id, allocation.invoiceId)).for("update")
      if (!invoice || invoice.companyId !== company.id || invoice.currency !== currency)
        throw new BusinessRuleError("Choose invoices of this company in the same currency.")
      await assertActive("invoice", invoice.id)
      const [paymentNet, invoiceNet] = await inTurn(
        () => netAllocated(tx, "payment", payment.id),
        () => netAllocated(tx, "invoice", invoice.id),
      )
      validateAllocation(allocation.amountMinor, amountMinor - paymentNet, invoice.amountMinor - invoiceNet)
      await tx.insert(s.bdPaymentAllocations).values({
        organisationId: getCurrentOrgId()!,
        paymentId: payment.id,
        invoiceId: invoice.id,
        amountMinor: allocation.amountMinor,
        allocatedAt: new Date(),
        createdBy: me.id,
      })
    }
    await audit(tx, me, "payment.record", "bd_payment", payment.id, {
      companyId: company.id,
      amountMinor,
      currency,
      allocations: allocations.map((a) => ({ ...a })),
      unappliedMinor: amountMinor - allocatedTotal,
    })
    return payment
  })
}

async function _reversePayment(paymentId: string, reason: string) {
  const me = await finance()
  paymentId = z.uuid().parse(paymentId)
  reason = z.string().trim().min(1).max(1000).parse(reason)
  if (!reason.trim()) throw new BusinessRuleError("A reason is required for a financial reversal.")
  const db = getUserDb()
  return db.transaction(async (tx) => {
    const [payment] = await tx.select(paymentCols).from(s.bdPayments).where(eq(s.bdPayments.id, paymentId)).for("update")
    if (!payment || payment.reversesPaymentId) throw new BusinessRuleError("Payment not found or already a reversal.")
    await assertActive("payment", payment.id)
    const [existing] = await tx.select(paymentCols).from(s.bdPayments).where(eq(s.bdPayments.reversesPaymentId, payment.id))
    if (existing) throw new BusinessRuleError("This payment has already been reversed.")
    const reversalKey = `reverse-${payment.id}`
    const reversal = await insertBdRow(tx, s.bdPayments, paymentCols, {
      organisationId: getCurrentOrgId()!,
      companyId: payment.companyId,
      paymentDate: isoToday(),
      amountMinor: payment.amountMinor,
      currency: payment.currency,
      notes: reason.trim(),
      idempotencyKey: reversalKey,
      reversesPaymentId: payment.id,
      recordedBy: me.id,
    })
    const allocations = await tx.select().from(s.bdPaymentAllocations).where(eq(s.bdPaymentAllocations.paymentId, payment.id))
    for (const allocation of allocations) {
      const [already] = await tx
        .select({ id: s.bdPaymentAllocations.id })
        .from(s.bdPaymentAllocations)
        .where(eq(s.bdPaymentAllocations.reversesAllocationId, allocation.id))
      if (!already)
        await tx.insert(s.bdPaymentAllocations).values({
          organisationId: getCurrentOrgId()!,
          paymentId: payment.id,
          invoiceId: allocation.invoiceId,
          amountMinor: allocation.amountMinor,
          allocatedAt: new Date(),
          reversesAllocationId: allocation.id,
          createdBy: me.id,
        })
    }
    await audit(tx, me, "payment.reverse", "bd_payment", payment.id, {
      reversalId: reversal.id,
      reason: reason.trim(),
      amountMinor: payment.amountMinor,
      currency: payment.currency,
    })
    return reversal
  })
}

/**
 * Payments that still have an unallocated balance (not a reversal, not itself reversed), keyset-paged on (payment date, id).
 * The balance is computed in SQL so filtering happens before paging (the old version filtered the newest 300 rows in memory).
 */
async function _unallocatedPayments(opts: { companyId?: string; cursor?: string | null } = {}) {
  const me = await requirePermission("bd:view"),
    db = getUserDb()
  if (me.role === "employee")
    return {
      ...finishKeysetPage<{
        payment: PaymentRow
        company: CompanyRow
        unallocatedMinor: number
      }>(
        [],
        PAGE_SIZE,
        "next",
        false,
        () => "",
        () => "",
      ),
      total: 0,
    }
  const { dir, cursor: cur } = parseDirCursor(opts.cursor)
  const allocated = sql<number>`coalesce((select sum(case when a.reverses_allocation_id is not null then -a.amount_minor else a.amount_minor end) from bd_payment_allocations a join bd_invoices i on i.id = a.invoice_id where a.payment_id = "bd_payments"."id"${notArchivedSql("i")}), 0)`
  const where = and(
    notArchived(s.bdPayments.archivedAt),
    notArchived(s.bdCompanies.archivedAt),
    sql`${s.bdPayments.reversesPaymentId} is null`,
    sql`not exists (select 1 from bd_payments r where r.reverses_payment_id = "bd_payments"."id"${notArchivedSql("r")})`,
    sql`${s.bdPayments.amountMinor} - ${allocated} > 0`,
    opts.companyId ? eq(s.bdPayments.companyId, z.uuid().parse(opts.companyId)) : undefined,
  )
  const size = PAGE_SIZE,
    back = queryDescending(true, dir)
  const [rows, [{ total }]] = await together(
    db,
    db
      .select({ payment: paymentCols, company: companyCols, allocatedMinor: allocated })
      .from(s.bdPayments)
      .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdPayments.companyId))
      .where(and(where, keysetPredicate(s.bdPayments.paymentDate, s.bdPayments.id, cur, dir, true, "date")))
      .orderBy(back ? desc(s.bdPayments.paymentDate) : asc(s.bdPayments.paymentDate), back ? desc(s.bdPayments.id) : asc(s.bdPayments.id))
      .limit(size + 1),
    db.select({ total: count() }).from(s.bdPayments).innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdPayments.companyId)).where(where),
  )
  const page = finishKeysetPage(
    rows,
    size,
    dir,
    !!cur,
    (r) => r.payment.paymentDate,
    (r) => r.payment.id,
  )
  return {
    ...page,
    total,
    rows: page.rows.map((x) => ({
      payment: x.payment,
      company: x.company,
      unallocatedMinor: Math.max(x.payment.amountMinor - Number(x.allocatedMinor), 0),
    })),
  }
}

const allocateInput = z.object({
  paymentId: z.uuid(),
  /** One per opened form: the same form sent twice is stored once. */
  submissionKey: z.string().max(90).optional(),
  allocations: z
    .array(z.object({ invoiceId: z.uuid(), amount: z.string().min(1).max(32) }))
    .min(1)
    .max(20),
})

/** Applies an existing (unapplied or partly applied) payment to invoices. Append-only: adds allocation rows. */
async function _allocatePayment(input: z.input<typeof allocateInput>) {
  const me = await finance()
  const p = allocateInput.parse(input)
  const allocations = p.allocations.map((a, i) => ({
    id: p.submissionKey ? submissionRecordId(getCurrentOrgId()!, me.id, `${p.submissionKey}:${i}`) : null,
    invoiceId: a.invoiceId,
    amountMinor: parseMinorAmount(a.amount),
  }))
  const db = getUserDb()
  return db.transaction(async (tx) => {
    const [payment] = await tx.select(paymentCols).from(s.bdPayments).where(eq(s.bdPayments.id, p.paymentId)).for("update")
    if (!payment || payment.reversesPaymentId) throw new BusinessRuleError("Payment not found.")
    // Save pressed again after the answer was lost: the payment row lock above makes this wait for the first save and then see its rows.
    const ids = allocations.flatMap((a) => a.id ?? [])
    const stored = ids.length ? await tx.select().from(s.bdPaymentAllocations).where(inArray(s.bdPaymentAllocations.id, ids)) : []
    if (stored.length) {
      const same = allocations.every((a) =>
        stored.some((x) => x.id === a.id && x.paymentId === payment.id && x.invoiceId === a.invoiceId && x.amountMinor === a.amountMinor),
      )
      if (same) return true
      throw new BusinessRuleError("Your first save already put this payment on an invoice. Reload the page to see what is left.")
    }
    await assertActive("payment", payment.id)
    const [reversed] = await tx.select({ id: s.bdPayments.id }).from(s.bdPayments).where(eq(s.bdPayments.reversesPaymentId, payment.id))
    if (reversed) throw new BusinessRuleError("A reversed payment cannot be allocated.")
    for (const allocation of allocations) {
      const [invoice] = await tx.select(invoiceCols).from(s.bdInvoices).where(eq(s.bdInvoices.id, allocation.invoiceId)).for("update")
      if (!invoice || invoice.companyId !== payment.companyId || invoice.currency !== payment.currency)
        throw new BusinessRuleError("Choose invoices of the same company in the same currency as the payment.")
      await assertActive("invoice", invoice.id)
      const [paymentNet, invoiceNet] = await inTurn(
        () => netAllocated(tx, "payment", payment.id),
        () => netAllocated(tx, "invoice", invoice.id),
      )
      validateAllocation(allocation.amountMinor, payment.amountMinor - paymentNet, invoice.amountMinor - invoiceNet)
      await tx.insert(s.bdPaymentAllocations).values({
        ...(allocation.id ? { id: allocation.id } : {}),
        organisationId: getCurrentOrgId()!,
        paymentId: payment.id,
        invoiceId: invoice.id,
        amountMinor: allocation.amountMinor,
        allocatedAt: new Date(),
        createdBy: me.id,
      })
    }
    await audit(tx, me, "payment.allocate", "bd_payment", payment.id, {
      allocations: allocations.map((a) => ({ invoiceId: a.invoiceId, amountMinor: a.amountMinor })),
    })
    return true
  })
}

export function paymentStatus(amountMinor: number, allocatedMinor: number, reversed: boolean) {
  if (reversed) return "Reversed"
  if (allocatedMinor <= 0) return "Unapplied"
  return allocatedMinor >= amountMinor ? "Applied" : "Partially applied"
}

async function _paymentRegister(opts: { search?: string; page?: number; companyId?: string; all?: boolean; cursor?: string | null } = {}) {
  const me = await requirePermission("bd:view")
  if (me.role === "employee")
    return { rows: [], total: 0, page: 1, pageSize: PAGE_SIZE, nextCursor: null, prevCursor: null, hasNext: false, hasPrev: false }
  const db = getUserDb()
  const { dir: rawDir, cursor: rawCur } = parseDirCursor(opts.cursor)
  const pattern = opts.search?.trim() ? likePat(opts.search) : null
  const dir = opts.all ? ("next" as const) : rawDir,
    cur = opts.all ? null : rawCur
  const size = PAGE_SIZE
  const keyset = keysetPredicate(s.bdPayments.paymentDate, s.bdPayments.id, cur, dir, true, "date")
  const where = and(
    notArchived(s.bdPayments.archivedAt),
    sql`${s.bdPayments.reversesPaymentId} is null`,
    opts.companyId ? eq(s.bdPayments.companyId, z.uuid().parse(opts.companyId)) : undefined,
    pattern
      ? or(
          ilike(s.bdCompanies.name, pattern),
          ilike(s.bdPayments.reference, pattern),
          ilike(s.bdPayments.method, pattern),
          sql`exists (select 1 from bd_payment_allocations a join bd_invoices i on i.id = a.invoice_id where a.payment_id = "bd_payments"."id" and i.invoice_number ilike ${pattern}${notArchivedSql("i")})`,
        )
      : undefined,
  )
  const [[{ total }], fetched] = await together(
    db,
    db
      .select({ total: count() })
      .from(s.bdPayments)
      .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdPayments.companyId))
      .where(and(where, notArchived(s.bdCompanies.archivedAt))),
    db
      .select({ payment: paymentCols, company: companyCols })
      .from(s.bdPayments)
      .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdPayments.companyId))
      .where(and(where, keyset, notArchived(s.bdCompanies.archivedAt)))
      .orderBy(
        queryDescending(true, dir) ? desc(s.bdPayments.paymentDate) : asc(s.bdPayments.paymentDate),
        queryDescending(true, dir) ? desc(s.bdPayments.id) : asc(s.bdPayments.id),
      )
      .limit(opts.all ? EXPORT_LIMIT : size + 1),
  )
  const pg = finishKeysetPage(
    fetched,
    opts.all ? Number.MAX_SAFE_INTEGER : size,
    dir,
    !!cur,
    (r) => r.payment.paymentDate,
    (r) => r.payment.id,
  )
  const rows = pg.rows
  const ids = rows.map((x) => x.payment.id)
  const [allocations, reversals] = ids.length
    ? await together(
        db,
        db
          .select({ allocation: s.bdPaymentAllocations, invoiceNumber: s.bdInvoices.invoiceNumber })
          .from(s.bdPaymentAllocations)
          .innerJoin(s.bdInvoices, eq(s.bdInvoices.id, s.bdPaymentAllocations.invoiceId))
          .where(and(inArray(s.bdPaymentAllocations.paymentId, ids), notArchived(s.bdInvoices.archivedAt)))
          .orderBy(asc(s.bdPaymentAllocations.createdAt), asc(s.bdInvoices.invoiceNumber), asc(s.bdPaymentAllocations.id)),
        db
          .select(paymentCols)
          .from(s.bdPayments)
          .where(and(inArray(s.bdPayments.reversesPaymentId, ids), notArchived(s.bdPayments.archivedAt))),
      )
    : [[], []]
  return {
    rows: rows.map((x) => {
      const mine = allocations.filter((a) => a.allocation.paymentId === x.payment.id)
      const allocatedMinor = mine.reduce(
        (sum, a) => sum + (a.allocation.reversesAllocationId ? -a.allocation.amountMinor : a.allocation.amountMinor),
        0,
      )
      const reversal = reversals.find((r) => r.reversesPaymentId === x.payment.id) ?? null
      return {
        ...x,
        allocations: mine,
        allocatedMinor,
        unallocatedMinor: reversal ? 0 : Math.max(x.payment.amountMinor - allocatedMinor, 0),
        reversal,
        status: paymentStatus(x.payment.amountMinor, allocatedMinor, Boolean(reversal)),
      }
    }),
    ...{ nextCursor: pg.nextCursor, prevCursor: pg.prevCursor, hasNext: pg.hasNext, hasPrev: pg.hasPrev },
    total: Number(total),
    page: 1,
    pageSize: size,
  }
}

export const recordPayment = bd(_recordPayment)
export const reversePayment = bd(_reversePayment)
export const unallocatedPayments = bdRead("unallocatedPayments", _unallocatedPayments)
export const allocatePayment = bd(_allocatePayment)
export const paymentRegister = bdRead("paymentRegister", _paymentRegister)
