/** Business Development: invoices and invoice documents. Public entry point remains ./service (barrel). */
import "server-only"
import { and, asc, count, desc, eq, ilike, inArray, lt, lte, or, sql } from "drizzle-orm"
import { getCurrentOrgId, getUserDb } from "@/db/rls"
import { z } from "zod"
import * as s from "@/db/schema"
import { normaliseBranding, printBrand } from "@/lib/branding/model"
import { can } from "@/lib/permissions"
import { PermissionError } from "@/lib/session"
import { getSettings } from "@/lib/settings"
import { buildInvoiceDocument } from "./invoice-document"
import { builtInInvoiceLogo } from "./brand-logo"
import {
  clampPageSize,
  decodeCursor,
  finishKeysetPage,
  keysetPredicate,
  parseDirCursor,
  queryDescending,
  splitCursorPage,
} from "@/lib/pagination"
import { together } from "@/db/together"
import { BusinessRuleError, invoiceDisplayStatus, parseMinorAmount, validateInvoiceTotal } from "./rules"
import { createdRecentlyBy, same, submissionInfo, type SubmissionInput } from "./submission-retry"
import {
  isoToday,
  isoDate,
  audit,
  bd,
  bdRead,
  requirePermission,
  finance,
  PAGE_SIZE,
  EXPORT_LIMIT,
  companyCols,
  quotationCols,
  workOrderCols,
  invoiceCols,
  paymentCols,
  notArchived,
  notArchivedSql,
  withoutKey,
  archiveSchemaReady,
  archiveOf,
  archiveRead,
  assertActive,
  type InvoiceRow,
  insertBdRow,
  likePat,
} from "./shared"

const invoiceInput = z.object({
  workOrderId: z.uuid(),
  invoiceNumber: z.string().trim().min(1).max(80),
  invoiceDate: isoDate,
  dueDate: z.union([z.literal(""), isoDate]).optional(),
  amount: z.string().max(32).optional(),
})

const invoiceEditInput = z.object({
  invoiceId: z.uuid(),
  invoiceNumber: z.string().trim().min(1).max(80),
  invoiceDate: isoDate,
  dueDate: z.union([z.literal(""), isoDate]).optional(),
  amount: z.string().min(1).max(32),
})

async function _createInvoice(
  input: {
    workOrderId: string
    invoiceNumber: string
    invoiceDate: string
    dueDate?: string
    amount?: string
  } & SubmissionInput,
) {
  const me = await finance()
  const submission = submissionInfo(input)
  input = invoiceInput.parse(input)
  const db = getUserDb()
  return db.transaction(async (tx) => {
    const [order] = await tx.select(workOrderCols).from(s.bdWorkOrders).where(eq(s.bdWorkOrders.id, input.workOrderId)).for("update")
    if (!order || ["Cancelled", "Not Started"].includes(order.status)) throw new BusinessRuleError("Invoice requires started work.")
    await assertActive("workOrder", order.id)
    await assertActive("company", order.companyId)
    if (submission.retry) {
      // Same form pressed Save again (usually after the save timeout): return the invoice the first attempt saved. The
      // work-order row lock above makes an overlapping retry wait for that save. Checked before the remaining-amount
      // rule, which would otherwise refuse the retry of a "blank amount = everything still due" invoice.
      const [saved] = await tx
        .select(invoiceCols)
        .from(s.bdInvoices)
        .where(
          and(
            eq(s.bdInvoices.workOrderId, order.id),
            eq(s.bdInvoices.invoiceNumber, input.invoiceNumber.trim().slice(0, 80)),
            eq(s.bdInvoices.invoiceDate, input.invoiceDate),
            same(s.bdInvoices.dueDate, input.dueDate || null),
            input.amount ? eq(s.bdInvoices.amountMinor, parseMinorAmount(input.amount)) : undefined,
            createdRecentlyBy(s.bdInvoices, me.id),
          ),
        )
        .orderBy(desc(s.bdInvoices.createdAt))
        .limit(1)
      if (saved) return saved
    }
    const existingInvoices = await tx
      .select({ amountMinor: s.bdInvoices.amountMinor })
      .from(s.bdInvoices)
      .where(and(eq(s.bdInvoices.workOrderId, order.id), notArchived(s.bdInvoices.archivedAt)))
    const invoicedMinor = existingInvoices.reduce((sum, invoice) => sum + invoice.amountMinor, 0)
    // Blank amount = invoice whatever is still uninvoiced on the work order (supports staged/partial invoicing).
    const amountMinor = input.amount ? parseMinorAmount(input.amount) : order.agreedAmountMinor - invoicedMinor
    if (input.dueDate && input.dueDate < input.invoiceDate) throw new BusinessRuleError("The due date cannot be before the invoice date.")
    validateInvoiceTotal(amountMinor, invoicedMinor, order.agreedAmountMinor)
    const invoiceNumber = input.invoiceNumber.trim().slice(0, 80)
    if (!invoiceNumber) throw new BusinessRuleError("Invoice number is required.")
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.invoiceDate)) throw new BusinessRuleError("Choose a valid invoice date.")
    const invoice = await insertBdRow(tx, s.bdInvoices, invoiceCols, {
      organisationId: getCurrentOrgId()!,
      invoiceNumber,
      companyId: order.companyId,
      workOrderId: order.id,
      invoiceDate: input.invoiceDate,
      dueDate: input.dueDate || null,
      amountMinor,
      currency: order.currency,
      status: "Issued",
      createdBy: me.id,
    })
    await audit(tx, me, "invoice.create", "bd_invoice", invoice.id, {
      invoiceNumber,
      amountMinor,
      currency: order.currency,
      status: "Issued",
      ...(submission.key ? { submissionKey: submission.key } : {}),
    })
    return invoice
  })
}

/**
 * Corrects an issued invoice (number, dates, amount) while no payment has ever been allocated to it. Once money is
 * applied the invoice is final again (corrections go through payment reversals). Serialised with payment allocation:
 * both lock the invoice row. The database enforces the same rule (migration 0015: RLS check + guard trigger).
 */
async function _updateInvoice(input: { invoiceId: string; invoiceNumber: string; invoiceDate: string; dueDate?: string; amount: string }) {
  const me = await finance()
  input = invoiceEditInput.parse(input)
  const db = getUserDb()
  return db.transaction(async (tx) => {
    const [invoice] = await tx.select(invoiceCols).from(s.bdInvoices).where(eq(s.bdInvoices.id, input.invoiceId)).for("update")
    if (!invoice) throw new BusinessRuleError("Invoice not found.")
    await assertActive("invoice", invoice.id)
    const [allocated] = await tx.select({ n: count() }).from(s.bdPaymentAllocations).where(eq(s.bdPaymentAllocations.invoiceId, invoice.id))
    if (Number(allocated.n) > 0)
      throw new BusinessRuleError(
        "This invoice has payments allocated, so it can no longer be edited. Record a reversal to correct a payment.",
      )
    const [order] = await tx.select(workOrderCols).from(s.bdWorkOrders).where(eq(s.bdWorkOrders.id, invoice.workOrderId)).for("update")
    const others = await tx
      .select({ amountMinor: s.bdInvoices.amountMinor })
      .from(s.bdInvoices)
      .where(and(eq(s.bdInvoices.workOrderId, order.id), sql`${s.bdInvoices.id} <> ${invoice.id}`, notArchived(s.bdInvoices.archivedAt)))
    const invoicedByOthers = others.reduce((sum, x) => sum + x.amountMinor, 0)
    const amountMinor = parseMinorAmount(input.amount)
    validateInvoiceTotal(amountMinor, invoicedByOthers, order.agreedAmountMinor)
    const dueDate = input.dueDate || null
    if (dueDate && dueDate < input.invoiceDate) throw new BusinessRuleError("The due date cannot be before the invoice date.")
    const next = { invoiceNumber: input.invoiceNumber.trim().slice(0, 80), invoiceDate: input.invoiceDate, dueDate, amountMinor }
    const changes: Record<string, { from: unknown; to: unknown }> = {}
    for (const k of Object.keys(next) as (keyof typeof next)[]) if (invoice[k] !== next[k]) changes[k] = { from: invoice[k], to: next[k] }
    if (!Object.keys(changes).length) return { invoice, changed: false }
    const [updated] = await tx.update(s.bdInvoices).set(next).where(eq(s.bdInvoices.id, invoice.id)).returning(invoiceCols)
    await audit(tx, me, "invoice.update", "bd_invoice", invoice.id, { invoiceNumber: updated.invoiceNumber, changes })
    return { invoice: updated, changed: true }
  })
}

async function _listInvoices(companyId?: string) {
  const me = await requirePermission("bd:view")
  const db = getUserDb()
  return db
    .select({ invoice: invoiceCols, company: companyCols, work: workOrderCols })
    .from(s.bdInvoices)
    .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdInvoices.companyId))
    .innerJoin(s.bdWorkOrders, eq(s.bdWorkOrders.id, s.bdInvoices.workOrderId))
    .where(
      and(
        notArchived(s.bdInvoices.archivedAt),
        notArchived(s.bdCompanies.archivedAt),
        notArchived(s.bdWorkOrders.archivedAt),
        companyId ? eq(s.bdInvoices.companyId, companyId) : undefined,
        me.role === "employee" ? eq(s.bdWorkOrders.assigneeId, me.id) : undefined,
      ),
    )
    .orderBy(desc(s.bdInvoices.invoiceDate))
    .limit(200)
}

async function _invoiceBalance(invoiceId: string, periodEnd = isoToday()) {
  const me = await requirePermission("bd:view")
  if (!z.uuid().safeParse(invoiceId).success || !/^\d{4}-\d{2}-\d{2}$/.test(periodEnd)) return null
  const db = getUserDb()
  const [row] = await db
    .select({ invoice: invoiceCols, work: workOrderCols })
    .from(s.bdInvoices)
    .innerJoin(s.bdWorkOrders, eq(s.bdWorkOrders.id, s.bdInvoices.workOrderId))
    .where(eq(s.bdInvoices.id, invoiceId))
  if (!row) return null
  if (me.role === "employee" && row.work.assigneeId !== me.id) throw new PermissionError()
  const allocations = await db
    .select({ allocation: s.bdPaymentAllocations, payment: paymentCols })
    .from(s.bdPaymentAllocations)
    .innerJoin(s.bdPayments, eq(s.bdPayments.id, s.bdPaymentAllocations.paymentId))
    .where(and(eq(s.bdPaymentAllocations.invoiceId, invoiceId), notArchived(s.bdPayments.archivedAt)))
  const cutoff = new Date(`${periodEnd}T23:59:59.999+05:30`).getTime()
  const known = allocations.filter(
    (x) =>
      x.payment.paymentDate <= periodEnd &&
      new Date(x.allocation.allocatedAt).getTime() <= cutoff &&
      new Date(x.allocation.createdAt).getTime() <= cutoff,
  )
  const net = known.reduce((sum, x) => sum + (x.allocation.reversesAllocationId ? -x.allocation.amountMinor : x.allocation.amountMinor), 0)
  return { invoice: row.invoice, outstandingMinor: Math.max(row.invoice.amountMinor - net, 0), allocatedMinor: net, periodEnd }
}

async function _invoiceRegister(companyId?: string) {
  const items = await listInvoices(companyId ? z.uuid().parse(companyId) : undefined)
  const ids = items.map((x) => x.invoice.id)
  const allocations = ids.length
    ? await getUserDb()
        .select({ allocation: s.bdPaymentAllocations, payment: paymentCols })
        .from(s.bdPaymentAllocations)
        .innerJoin(s.bdPayments, eq(s.bdPayments.id, s.bdPaymentAllocations.paymentId))
        .where(and(inArray(s.bdPaymentAllocations.invoiceId, ids), notArchived(s.bdPayments.archivedAt)))
    : []
  const end = isoToday(),
    cutoff = new Date(`${end}T23:59:59.999+05:30`).getTime()
  return items.map((item) => {
    const events = allocations.filter(
      (x) =>
        x.allocation.invoiceId === item.invoice.id &&
        x.payment.paymentDate <= end &&
        new Date(x.allocation.createdAt).getTime() <= cutoff &&
        new Date(x.allocation.allocatedAt).getTime() <= cutoff,
    )
    const allocatedMinor = events.reduce(
      (sum, x) => sum + (x.allocation.reversesAllocationId ? -x.allocation.amountMinor : x.allocation.amountMinor),
      0,
    )
    const outstandingMinor = Math.max(item.invoice.amountMinor - allocatedMinor, 0)
    const status = invoiceDisplayStatus(item.invoice.amountMinor, allocatedMinor, item.invoice.dueDate, end)
    return { ...item, allocatedMinor, outstandingMinor, status }
  })
}

/** A payment is part of an invoice's paid amount once it is dated today or earlier, and not while it is archived. */
const countsTowardBalance = (payment: { archivedAt: Date | null; paymentDate: string }, asOf: string) =>
  !payment.archivedAt && payment.paymentDate <= asOf

async function _invoiceDetail(invoiceId: string) {
  const me = await requirePermission("bd:view")
  invoiceId = z.uuid().parse(invoiceId)
  const db = getUserDb()
  const [[row], allocationRows, archive] = await together(
    db,
    db
      .select({
        invoice: invoiceCols,
        company: companyCols,
        work: workOrderCols,
        // What the edit form may go up to is this subtracted from the agreed amount: the same sum as in _updateInvoice.
        othersMinor: sql<number>`(select coalesce(sum(o.amount_minor), 0) from bd_invoices o where o.work_order_id = ${s.bdWorkOrders.id} and o.id <> ${s.bdInvoices.id}${notArchivedSql("o")})`,
      })
      .from(s.bdInvoices)
      .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdInvoices.companyId))
      .innerJoin(s.bdWorkOrders, eq(s.bdWorkOrders.id, s.bdInvoices.workOrderId))
      .where(eq(s.bdInvoices.id, invoiceId)),
    // History keeps archived payments (audit trail); only the balance below excludes them.
    // Archiving a reversed payment used to erase both rows from this page entirely.
    db
      .select({
        allocation: s.bdPaymentAllocations,
        payment: paymentCols,
        paymentArchivedAt: archiveSchemaReady() ? s.bdPayments.archivedAt : sql<Date | null>`null::timestamptz`,
      })
      .from(s.bdPaymentAllocations)
      .innerJoin(s.bdPayments, eq(s.bdPayments.id, s.bdPaymentAllocations.paymentId))
      .where(eq(s.bdPaymentAllocations.invoiceId, invoiceId))
      .orderBy(asc(s.bdPaymentAllocations.createdAt)),
    archiveRead("invoice", invoiceId),
  )
  if (!row) return null
  if (me.role === "employee" && row.work.assigneeId !== me.id) throw new PermissionError()
  const allocations = allocationRows.map((x) => ({ allocation: x.allocation, payment: { ...x.payment, archivedAt: x.paymentArchivedAt } }))
  const todayDate = isoToday()
  // As of today, like the register/list/assistant: a future-dated payment does not make the
  // invoice "Paid" here while every list still shows it outstanding (and vice versa).
  const allocatedMinor = allocations
    .filter((x) => countsTowardBalance(x.payment, todayDate))
    .reduce((sum, x) => sum + (x.allocation.reversesAllocationId ? -x.allocation.amountMinor : x.allocation.amountMinor), 0)
  const outstandingMinor = Math.max(row.invoice.amountMinor - allocatedMinor, 0)
  const status = invoiceDisplayStatus(row.invoice.amountMinor, allocatedMinor, row.invoice.dueDate, todayDate)
  const { othersMinor, ...record } = row
  const editableUpToMinor = row.work.agreedAmountMinor - Number(othersMinor)
  return { ...record, allocations, allocatedMinor, outstandingMinor, editableUpToMinor, status, archive: archiveOf(archive) }
}

/** The invoice page: the detail and the printable copy made from it, so the invoice is read once. */
async function _invoiceView(invoiceId: string) {
  const detail = await _invoiceDetail(invoiceId)
  return detail && { detail, doc: await printable(detail) }
}

/** Printable invoice (PDF): invoiceDetail's permission checks and balances, plus the quotation lines and issuer details. */
const _invoiceDocument = async (invoiceId: string) => (await _invoiceView(invoiceId))?.doc ?? null

async function printable(detail: NonNullable<Awaited<ReturnType<typeof _invoiceDetail>>>) {
  const db = getUserDb()
  const id = detail.work.quotationId
  const [[quote], items] = await together(
    db,
    db.select(quotationCols).from(s.bdQuotations).where(eq(s.bdQuotations.id, id)),
    db.select().from(s.bdQuotationItems).where(eq(s.bdQuotationItems.quotationId, id)).orderBy(asc(s.bdQuotationItems.lineNo)),
  )
  const settings = await getSettings(db)
  return buildInvoiceDocument({
    ...detail,
    // The client's copy lists exactly the payments its balance is made of; the archived ones stay in the page's own history.
    allocations: detail.allocations.filter((x) => countsTowardBalance(x.payment, isoToday())),
    quote: quote ?? null,
    items: quote ? items : [],
    issuer: { ...settings.invoiceIssuer, logo: settings.invoiceIssuer.logo || builtInInvoiceLogo() },
    brand: printBrand(normaliseBranding(settings.branding)),
  })
}

/** Paged invoice register with balances as of today (status filter applies to the computed status). */
async function _invoicePage(
  opts: { search?: string; status?: string; companyId?: string; page?: number; all?: boolean; cursor?: string | null } = {},
) {
  const me = await requirePermission("bd:view")
  const { dir: rawDir, cursor: rawCur } = parseDirCursor(opts.cursor)
  const pattern = opts.search?.trim() ? likePat(opts.search) : null
  const dir = opts.all ? ("next" as const) : rawDir,
    cur = opts.all ? null : rawCur
  const size = PAGE_SIZE
  const keyset = keysetPredicate(s.bdInvoices.invoiceDate, s.bdInvoices.id, cur, dir, true, "date")
  const db = getUserDb(),
    todayDate = isoToday()
  const net = sql<number>`coalesce((select sum(case when a.reverses_allocation_id is null then a.amount_minor else -a.amount_minor end) from bd_payment_allocations a join bd_payments p on p.id = a.payment_id where a.invoice_id = "bd_invoices"."id" and p.payment_date <= ${todayDate}${notArchivedSql("p")}), 0)::bigint`
  const statusSql = sql<string>`case when ${s.bdInvoices.amountMinor} - ${net} <= 0 then 'Paid' when ${net} > 0 then 'Partially paid' when ${s.bdInvoices.dueDate} < ${todayDate} then 'Overdue' else 'Outstanding' end`
  const where = and(
    notArchived(s.bdInvoices.archivedAt),
    notArchived(s.bdWorkOrders.archivedAt),
    opts.companyId ? eq(s.bdInvoices.companyId, z.uuid().parse(opts.companyId)) : undefined,
    me.role === "employee" ? eq(s.bdWorkOrders.assigneeId, me.id) : undefined,
    pattern ? or(ilike(s.bdCompanies.name, pattern), ilike(s.bdInvoices.invoiceNumber, pattern)) : undefined,
    opts.status === "Unpaid" || opts.status === "Overdue" ? sql`${s.bdInvoices.amountMinor} - ${net} > 0` : undefined,
    // Late counts a partly paid invoice too, like the menu badge and the BD dashboard (bdWaiting).
    opts.status === "Overdue" ? lt(s.bdInvoices.dueDate, todayDate) : undefined,
    opts.status && opts.status !== "Unpaid" && opts.status !== "Overdue" ? sql`${statusSql} = ${opts.status}` : undefined,
  )
  const [[{ total }], rows, balances] = await together(
    db,
    db
      .select({ total: count() })
      .from(s.bdInvoices)
      .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdInvoices.companyId))
      .innerJoin(s.bdWorkOrders, eq(s.bdWorkOrders.id, s.bdInvoices.workOrderId))
      .where(and(where, notArchived(s.bdCompanies.archivedAt))),
    db
      .select({ invoice: invoiceCols, company: companyCols, work: workOrderCols, allocatedMinor: net, status: statusSql })
      .from(s.bdInvoices)
      .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdInvoices.companyId))
      .innerJoin(s.bdWorkOrders, eq(s.bdWorkOrders.id, s.bdInvoices.workOrderId))
      .where(and(where, keyset, notArchived(s.bdCompanies.archivedAt)))
      .orderBy(
        queryDescending(true, dir) ? desc(s.bdInvoices.invoiceDate) : asc(s.bdInvoices.invoiceDate),
        queryDescending(true, dir) ? desc(s.bdInvoices.id) : asc(s.bdInvoices.id),
      )
      .limit(opts.all ? EXPORT_LIMIT : size + 1),
    // One company's money in each currency, over all of its invoices and not only this page of them.
    db
      .select({
        currency: s.bdInvoices.currency,
        amountMinor: sql<number>`sum(${s.bdInvoices.amountMinor})`,
        allocatedMinor: sql<number>`sum(${net})`,
        outstandingMinor: sql<number>`sum(greatest(${s.bdInvoices.amountMinor} - ${net}, 0))`,
      })
      .from(s.bdInvoices)
      .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdInvoices.companyId))
      .innerJoin(s.bdWorkOrders, eq(s.bdWorkOrders.id, s.bdInvoices.workOrderId))
      .where(and(where, notArchived(s.bdCompanies.archivedAt)))
      .groupBy(s.bdInvoices.currency)
      .orderBy(s.bdInvoices.currency)
      .limit(opts.companyId ? 50 : 0),
  )
  const pg = finishKeysetPage(
    rows,
    opts.all ? Number.MAX_SAFE_INTEGER : size,
    dir,
    !!cur,
    (r) => r.invoice.invoiceDate,
    (r) => r.invoice.id,
  )
  return {
    ...pg,
    rows: pg.rows.map((r) => ({
      ...r,
      allocatedMinor: Number(r.allocatedMinor),
      outstandingMinor: Math.max(r.invoice.amountMinor - Number(r.allocatedMinor), 0),
    })),
    balances,
    total: Number(total),
    page: 1,
    pageSize: size,
  }
}

/** Unpaid invoices for the Follow-ups page, the longest waiting first; one without a due date is due now. For finance roles only. */
async function _moneyToCollect({ mine = false, limit = 10 }: { mine?: boolean; limit?: number } = {}) {
  const me = await requirePermission("bd:view")
  if (!can(me.role, "bd:finance")) return { rows: [], total: 0 }
  const todayDate = isoToday()
  const paid = sql<number>`coalesce((select sum(case when a.reverses_allocation_id is null then a.amount_minor else -a.amount_minor end) from bd_payment_allocations a join bd_payments p on p.id = a.payment_id where a.invoice_id = "bd_invoices"."id" and p.payment_date <= ${todayDate}${notArchivedSql("p")}), 0)::bigint`
  const due = sql<string>`coalesce(${s.bdInvoices.dueDate}, ${todayDate}::date)`
  const rows = await getUserDb()
    .select({
      total: sql<number>`count(*) over ()::int`,
      id: s.bdInvoices.id,
      number: s.bdInvoices.invoiceNumber,
      dueDate: s.bdInvoices.dueDate,
      currency: s.bdInvoices.currency,
      amountMinor: s.bdInvoices.amountMinor,
      paidMinor: paid,
      companyId: s.bdCompanies.id,
      company: s.bdCompanies.name,
      phone: s.bdCompanies.phone,
    })
    .from(s.bdInvoices)
    .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdInvoices.companyId))
    .innerJoin(s.bdWorkOrders, eq(s.bdWorkOrders.id, s.bdInvoices.workOrderId))
    .where(
      and(
        notArchived(s.bdInvoices.archivedAt),
        notArchived(s.bdWorkOrders.archivedAt),
        notArchived(s.bdCompanies.archivedAt),
        mine ? eq(s.bdWorkOrders.assigneeId, me.id) : undefined,
        sql`${s.bdInvoices.amountMinor} > ${paid}`,
      ),
    )
    .orderBy(asc(due), asc(s.bdInvoices.id))
    .limit(limit)
  return {
    rows: rows.map(({ paidMinor, ...r }) => ({ ...withoutKey(r, "total"), outstandingMinor: r.amountMinor - Number(paidMinor) })),
    total: rows[0]?.total ?? 0,
  }
}

/** Load each company's latest unpaid invoices in one verified query for the payment allocation forms. */
async function _unpaidInvoicesByCompany(companyIds: string[]) {
  const me = await requirePermission("bd:view")
  const ids = [...new Set(companyIds.map((id) => z.uuid().parse(id)))]
  if (!ids.length) return {} as Record<string, { invoice: InvoiceRow; allocatedMinor: number; status: string; outstandingMinor: number }[]>
  const db = getUserDb(),
    todayDate = isoToday()
  const net = sql<number>`coalesce((select sum(case when a.reverses_allocation_id is null then a.amount_minor else -a.amount_minor end) from bd_payment_allocations a join bd_payments p on p.id = a.payment_id where a.invoice_id = "bd_invoices"."id" and p.payment_date <= ${todayDate}${notArchivedSql("p")}), 0)::bigint`
  const statusSql = sql<string>`case when ${s.bdInvoices.amountMinor} - ${net} <= 0 then 'Paid' when ${net} > 0 then 'Partially paid' when ${s.bdInvoices.dueDate} < ${todayDate} then 'Overdue' else 'Outstanding' end`
  const ranked = db
    .select({
      invoiceId: s.bdInvoices.id,
      organisationId: s.bdInvoices.organisationId,
      invoiceNumber: s.bdInvoices.invoiceNumber,
      companyId: s.bdInvoices.companyId,
      workOrderId: s.bdInvoices.workOrderId,
      invoiceDate: s.bdInvoices.invoiceDate,
      dueDate: s.bdInvoices.dueDate,
      amountMinor: s.bdInvoices.amountMinor,
      currency: s.bdInvoices.currency,
      invoiceStatus: s.bdInvoices.status,
      createdBy: s.bdInvoices.createdBy,
      createdAt: s.bdInvoices.createdAt,
      allocatedMinor: net.as("allocated_minor"),
      computedStatus: statusSql.as("computed_status"),
      rowNumber:
        sql<number>`row_number() over (partition by ${s.bdInvoices.companyId} order by ${s.bdInvoices.invoiceDate} desc, ${s.bdInvoices.createdAt} desc)`.as(
          "row_number",
        ),
    })
    .from(s.bdInvoices)
    .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdInvoices.companyId))
    .innerJoin(s.bdWorkOrders, eq(s.bdWorkOrders.id, s.bdInvoices.workOrderId))
    .where(
      and(
        notArchived(s.bdInvoices.archivedAt),
        notArchived(s.bdCompanies.archivedAt),
        notArchived(s.bdWorkOrders.archivedAt),
        inArray(s.bdInvoices.companyId, ids),
        me.role === "employee" ? eq(s.bdWorkOrders.assigneeId, me.id) : undefined,
        sql`${s.bdInvoices.amountMinor} - ${net} > 0`,
      ),
    )
    .as("ranked_unpaid_invoices")
  const rows = await db
    .select()
    .from(ranked)
    .where(lte(ranked.rowNumber, PAGE_SIZE))
    .orderBy(desc(ranked.invoiceDate), desc(ranked.createdAt))
  const result: Record<string, { invoice: InvoiceRow; allocatedMinor: number; status: string; outstandingMinor: number }[]> = {}
  for (const row of rows) {
    const invoice: InvoiceRow = {
      id: row.invoiceId,
      organisationId: row.organisationId,
      invoiceNumber: row.invoiceNumber,
      companyId: row.companyId,
      workOrderId: row.workOrderId,
      invoiceDate: row.invoiceDate,
      dueDate: row.dueDate,
      amountMinor: row.amountMinor,
      currency: row.currency,
      status: row.invoiceStatus,
      createdBy: row.createdBy,
      createdAt: row.createdAt,
    }
    const allocatedMinor = Number(row.allocatedMinor)
    const item = {
      invoice,
      allocatedMinor,
      status: row.computedStatus,
      outstandingMinor: Math.max(invoice.amountMinor - allocatedMinor, 0),
    }
    ;(result[invoice.companyId] ??= []).push(item)
  }
  return result
}

async function _listInvoicesCursor(companyId: string | undefined, cursorRaw: string | null | undefined, pageSize = 50) {
  const me = await requirePermission("bd:view")
  const db = getUserDb()
  const cur = decodeCursor(cursorRaw ?? null)
  // orderBy desc invoiceDate, desc id; keyset: (invoiceDate,id) < (k,id)
  const keyset = cur
    ? or(lt(s.bdInvoices.invoiceDate, cur.k), and(eq(s.bdInvoices.invoiceDate, cur.k), lt(s.bdInvoices.id, cur.id)))
    : undefined
  const size = clampPageSize(pageSize, 50, 100)
  const rows = await db
    .select({ invoice: invoiceCols, company: companyCols, work: workOrderCols })
    .from(s.bdInvoices)
    .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdInvoices.companyId))
    .innerJoin(s.bdWorkOrders, eq(s.bdWorkOrders.id, s.bdInvoices.workOrderId))
    .where(
      and(
        notArchived(s.bdInvoices.archivedAt),
        notArchived(s.bdCompanies.archivedAt),
        notArchived(s.bdWorkOrders.archivedAt),
        companyId ? eq(s.bdInvoices.companyId, companyId) : undefined,
        me.role === "employee" ? eq(s.bdWorkOrders.assigneeId, me.id) : undefined,
        keyset,
      ),
    )
    .orderBy(desc(s.bdInvoices.invoiceDate), desc(s.bdInvoices.id))
    .limit(size + 1)
  return splitCursorPage(
    rows,
    size,
    (r) => r.invoice.invoiceDate,
    (r) => r.invoice.id,
  )
}

export const listInvoicesCursor = bdRead("listInvoicesCursor", _listInvoicesCursor)
export const createInvoice = bd(_createInvoice)
export const updateInvoice = bd(_updateInvoice)
export const listInvoices = bdRead("listInvoices", _listInvoices)
export const invoiceBalance = bdRead("invoiceBalance", _invoiceBalance)
export const invoiceRegister = bdRead("invoiceRegister", _invoiceRegister)
export const invoiceDetail = bdRead("invoiceDetail", _invoiceDetail)
export const invoiceView = bdRead("invoiceView", _invoiceView)
export const invoiceDocument = bd(_invoiceDocument)
export const invoicePage = bdRead("invoicePage", _invoicePage)
export const moneyToCollect = bdRead("moneyToCollect", _moneyToCollect)
export const unpaidInvoicesByCompany = bdRead("unpaidInvoicesByCompany", _unpaidInvoicesByCompany)
