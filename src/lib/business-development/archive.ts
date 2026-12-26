/** Business Development: archiving (soft delete, migration 0056). Public entry point remains ./service (barrel). */
import { formatDate } from "@/lib/dates"
import "server-only"
import { and, asc, desc, eq, inArray, isNotNull, isNull, or, sql, type AnyColumn } from "drizzle-orm"
import type { Tx } from "@/db"
import { getUserDb } from "@/db/rls"
import { z } from "zod"
import * as s from "@/db/schema"
import { finishKeysetPage, keysetPredicate, parseDirCursor, queryDescending, type KeysetPage } from "@/lib/pagination"
import { BusinessRuleError, formatMinorAmount } from "./rules"
import { archiveInfo, archiveSchemaReady, audit, bd, bdRead, requirePermission, requireReadPermission, BD_ARCHIVE_LABEL, type BdArchiveKind } from "./shared"

export type { BdArchiveKind }

const archiveInput = z.object({
  kind: z.enum(["company", "enquiry", "quotation", "workOrder", "invoice", "payment"]),
  id: z.uuid(),
  reason: z.string().trim().min(3, "Give a short reason for archiving (at least 3 characters).").max(500),
})

export type BdArchiveResult = {
  kind: BdArchiveKind
  id: string
  /** How many records were archived, including cascade children. */
  archived: Record<"companies" | "enquiries" | "quotations" | "workOrders" | "invoices" | "payments", number>
}

/**
 * Archives one BD record (Admin only: records:archive, same as recruitment records) and cascade-archives
 * its chain so test/QA records can be cleaned out of every list, total and report in one action:
 *  - company   -> its enquiries, quotations, work orders, invoices and payments
 *  - enquiry   -> its quotations, work orders and their invoices (company payments stay: they may cover
 *                 other work; allocations to archived invoices stop counting in balances)
 *  - quotation -> its work order and that order's invoices
 *  - workOrder -> its invoices
 *  - invoice   -> just the invoice (its allocations stop counting; the payment stays, now unapplied)
 *  - payment   -> the payment and its reversal row, if any (allocations stop counting in balances;
 *                 reversePayment remains the correction route for real money mistakes)
 * Already-archived children are left as they are. Nothing is deleted: rows, history and the audit
 * trail stay, and the audit log records the cascade counts.
 */
async function _archiveBdRecord(input: { kind: BdArchiveKind; id: string; reason: string }): Promise<BdArchiveResult> {
  const me = await requirePermission("records:archive")
  const { kind, id, reason } = archiveInput.parse(input)
  if (!archiveSchemaReady())
    throw new BusinessRuleError(
      "Archiving is not available yet: a database update (migration 0056) is still pending. Nothing was changed — ask an administrator to apply the pending migration, then try again.",
    )
  const db = getUserDb()
  const archivedAt = new Date()
  const set = { archivedAt, archivedBy: me.id, archiveReason: reason }
  const counts: BdArchiveResult["archived"] = { companies: 0, enquiries: 0, quotations: 0, workOrders: 0, invoices: 0, payments: 0 }
  return db.transaction(async (tx) => {
    // Lock the primary row first so two admins cannot archive the same chain twice.
    const primary = {
      company: s.bdCompanies,
      enquiry: s.bdEnquiries,
      quotation: s.bdQuotations,
      workOrder: s.bdWorkOrders,
      invoice: s.bdInvoices,
      payment: s.bdPayments,
    }[kind]
    // Payment reversal check rides on the lock row (reverses_payment_id exists on every schema version);
    // it used to be a second SELECT after the lock.
    const [row] =
      kind === "payment"
        ? await tx
            .select({ id: s.bdPayments.id, archivedAt: s.bdPayments.archivedAt, reversesPaymentId: s.bdPayments.reversesPaymentId })
            .from(s.bdPayments)
            .where(eq(s.bdPayments.id, id))
            .for("update")
            .then((rows) => rows.map((r) => ({ ...r })))
        : await tx
            .select({ id: primary.id, archivedAt: primary.archivedAt })
            .from(primary)
            .where(eq(primary.id, id))
            .for("update")
            .then((rows) => rows.map((r) => ({ ...r, reversesPaymentId: null as string | null })))
    if (!row) throw new BusinessRuleError(`This ${BD_ARCHIVE_LABEL[kind]} was not found.`)
    if (row.archivedAt) throw new BusinessRuleError(`This ${BD_ARCHIVE_LABEL[kind]} is already archived.`)
    if (kind === "payment" && row.reversesPaymentId)
      throw new BusinessRuleError(
        "This row is a payment reversal. Archive the original payment instead; its reversal is archived with it.",
      )

    const archiveWhere = async (
      table:
        | typeof s.bdCompanies
        | typeof s.bdEnquiries
        | typeof s.bdQuotations
        | typeof s.bdWorkOrders
        | typeof s.bdInvoices
        | typeof s.bdPayments,
      where: ReturnType<typeof and>,
      withUpdatedAt: boolean,
    ) => {
      const rows = await tx
        // Cast only for typing: every BD table has the archive trio; updatedAt is set only where it exists.
        .update(table as typeof s.bdCompanies)
        .set(withUpdatedAt ? { ...set, updatedAt: archivedAt } : set)
        .where(and(where, isNull(table.archivedAt)))
        .returning({ id: table.id })
      return rows.map((r) => r.id)
    }

    // TEST12 fast path: cascade updates go straight by foreign key instead of first SELECTing every
    // child id list and then UPDATEing by id list (enquiry archive was 2 id SELECTs + 4 UPDATEs; company
    // was 3 + 6). Already-archived children are skipped by archiveWhere's archived_at IS NULL, exactly
    // as before, and counts still come from RETURNING. The one id list still needed is work orders when
    // invoices must follow them (an already-archived work order's active invoices must still archive,
    // and invoices carry no enquiry/quotation key) — except for a company, whose invoices carry
    // company_id and update directly with no SELECT at all.
    let workOrderIds: string[] = []
    if (kind === "enquiry" || kind === "quotation") {
      const by = kind === "enquiry" ? eq(s.bdWorkOrders.enquiryId, id) : eq(s.bdWorkOrders.quotationId, id)
      workOrderIds = (await tx.select({ id: s.bdWorkOrders.id }).from(s.bdWorkOrders).where(by)).map((r) => r.id)
    }

    if (kind === "company") {
      counts.companies = (await archiveWhere(s.bdCompanies, eq(s.bdCompanies.id, id), true)).length
      counts.enquiries = (await archiveWhere(s.bdEnquiries, eq(s.bdEnquiries.companyId, id), true)).length
      counts.quotations = (await archiveWhere(s.bdQuotations, eq(s.bdQuotations.companyId, id), true)).length
      counts.workOrders = (await archiveWhere(s.bdWorkOrders, eq(s.bdWorkOrders.companyId, id), true)).length
      counts.invoices = (await archiveWhere(s.bdInvoices, eq(s.bdInvoices.companyId, id), false)).length
      counts.payments = (await archiveWhere(s.bdPayments, eq(s.bdPayments.companyId, id), false)).length
    } else if (kind === "enquiry") {
      counts.enquiries = (await archiveWhere(s.bdEnquiries, eq(s.bdEnquiries.id, id), true)).length
      counts.quotations = (await archiveWhere(s.bdQuotations, eq(s.bdQuotations.enquiryId, id), true)).length
      if (workOrderIds.length) {
        counts.workOrders = (await archiveWhere(s.bdWorkOrders, inArray(s.bdWorkOrders.id, workOrderIds), true)).length
        counts.invoices = (await archiveWhere(s.bdInvoices, inArray(s.bdInvoices.workOrderId, workOrderIds), false)).length
      }
    } else if (kind === "quotation") {
      counts.quotations = (await archiveWhere(s.bdQuotations, eq(s.bdQuotations.id, id), true)).length
      if (workOrderIds.length) {
        counts.workOrders = (await archiveWhere(s.bdWorkOrders, inArray(s.bdWorkOrders.id, workOrderIds), true)).length
        counts.invoices = (await archiveWhere(s.bdInvoices, inArray(s.bdInvoices.workOrderId, workOrderIds), false)).length
      }
    } else if (kind === "workOrder") {
      counts.workOrders = (await archiveWhere(s.bdWorkOrders, eq(s.bdWorkOrders.id, id), true)).length
      counts.invoices = (await archiveWhere(s.bdInvoices, eq(s.bdInvoices.workOrderId, id), false)).length
    } else if (kind === "invoice") {
      counts.invoices = (await archiveWhere(s.bdInvoices, eq(s.bdInvoices.id, id), false)).length
    } else if (kind === "payment") {
      counts.payments =
        (await archiveWhere(s.bdPayments, eq(s.bdPayments.id, id), false)).length +
        (await archiveWhere(s.bdPayments, eq(s.bdPayments.reversesPaymentId, id), false)).length
    }

    await audit(tx, me, `${kind}.archive`, `bd_${kind === "workOrder" ? "work_order" : kind}`, id, {
      reason,
      cascade: counts,
    })
    return { kind, id, archived: counts }
  })
}

/** Whether archiving is available (migration 0056 applied); pages hide/disable the action before then. */
async function _bdArchiveSchemaReady() {
  await requirePermission("bd:view")
  return archiveSchemaReady()
}

const restoreInput = z.object({
  kind: z.enum(["company", "enquiry", "quotation", "workOrder", "invoice", "payment"]),
  id: z.uuid(),
})

/**
 * Lightweight archive-state read for the client's verify-before-error poll (TEST12): after an archive
 * timeout or a generic failure, the client checks whether the record actually archived before telling
 * staff it failed. Admin only, same permission as archiving itself; one indexed row.
 */
async function _bdArchiveStatus(input: { kind: BdArchiveKind; id: string }) {
  await requireReadPermission("records:archive")
  const { kind, id } = restoreInput.parse(input)
  const info = await archiveInfo(kind, id)
  return { archived: info.archivedAt !== null, archivedAt: info.archivedAt }
}


export type BdRestoreResult = BdArchiveResult & {
  restored: BdArchiveResult["archived"]
  /** Every row brought back, so the Archived list can drop the whole cascade at once. */ restoredIds: string[]
}

/**
 * Archived invoices and payments do not count, so their money may have been invoiced or used again since. Refuses a restore that would
 * leave work invoiced above its agreed amount, an invoice paid above its total, or a payment used for more than it is.
 */
async function assertRestoredMoneyFits(tx: Tx, restoredIds: string[]) {
  if (!restoredIds.length) return
  const restoredOrders = await tx
    .select({ id: s.bdInvoices.workOrderId })
    .from(s.bdInvoices)
    .where(or(inArray(s.bdInvoices.id, restoredIds), inArray(s.bdInvoices.workOrderId, restoredIds)))
  const orderIds = [...new Set(restoredOrders.map((r) => r.id))]
  if (orderIds.length) {
    const orders = await tx
      .select({
        id: s.bdWorkOrders.id,
        number: s.bdWorkOrders.orderNumber,
        agreedMinor: s.bdWorkOrders.agreedAmountMinor,
        currency: s.bdWorkOrders.currency,
      })
      .from(s.bdWorkOrders)
      .where(inArray(s.bdWorkOrders.id, orderIds))
      .orderBy(asc(s.bdWorkOrders.id))
      .for("update")
    const totals = await tx
      .select({ id: s.bdInvoices.workOrderId, minor: sql<number>`sum(${s.bdInvoices.amountMinor})`.mapWith(Number) })
      .from(s.bdInvoices)
      .where(and(inArray(s.bdInvoices.workOrderId, orderIds), isNull(s.bdInvoices.archivedAt)))
      .groupBy(s.bdInvoices.workOrderId)
    for (const order of orders)
      if ((totals.find((t) => t.id === order.id)?.minor ?? 0) > order.agreedMinor)
        throw new BusinessRuleError(
          `Not restored: the invoices for work order ${order.number} would be more than the agreed ${formatMinorAmount(order.agreedMinor, order.currency)}. Archive or lower the other invoice first, then restore this again.`,
        )
  }

  const links = await tx
    .select({ paymentId: s.bdPaymentAllocations.paymentId, invoiceId: s.bdPaymentAllocations.invoiceId })
    .from(s.bdPaymentAllocations)
    .where(or(inArray(s.bdPaymentAllocations.paymentId, restoredIds), inArray(s.bdPaymentAllocations.invoiceId, restoredIds)))
  if (!links.length) return
  const paymentIds = [...new Set(links.map((l) => l.paymentId))]
  const invoiceIds = [...new Set(links.map((l) => l.invoiceId))]
  // Payments before invoices, the order in which a payment is put on an invoice.
  const payments = await tx
    .select({ id: s.bdPayments.id, amountMinor: s.bdPayments.amountMinor, currency: s.bdPayments.currency, date: s.bdPayments.paymentDate })
    .from(s.bdPayments)
    .where(inArray(s.bdPayments.id, paymentIds))
    .orderBy(asc(s.bdPayments.id))
    .for("update")
  const invoices = await tx
    .select({ id: s.bdInvoices.id, number: s.bdInvoices.invoiceNumber, amountMinor: s.bdInvoices.amountMinor })
    .from(s.bdInvoices)
    .where(inArray(s.bdInvoices.id, invoiceIds))
    .orderBy(asc(s.bdInvoices.id))
    .for("update")
  const used = async (by: typeof s.bdPaymentAllocations.paymentId | typeof s.bdPaymentAllocations.invoiceId, ids: string[]) => {
    const rows = await tx
      .select({
        id: by,
        minor: sql<number>`sum(case when ${s.bdPaymentAllocations.reversesAllocationId} is null then ${s.bdPaymentAllocations.amountMinor} else -${s.bdPaymentAllocations.amountMinor} end)`.mapWith(Number),
      })
      .from(s.bdPaymentAllocations)
      .innerJoin(s.bdPayments, eq(s.bdPayments.id, s.bdPaymentAllocations.paymentId))
      .innerJoin(s.bdInvoices, eq(s.bdInvoices.id, s.bdPaymentAllocations.invoiceId))
      .where(and(inArray(by, ids), isNull(s.bdPayments.archivedAt), isNull(s.bdInvoices.archivedAt)))
      .groupBy(by)
    return new Map(rows.map((r) => [r.id, r.minor]))
  }
  const usedOfPayment = await used(s.bdPaymentAllocations.paymentId, paymentIds)
  for (const p of payments)
    if ((usedOfPayment.get(p.id) ?? 0) > p.amountMinor)
      throw new BusinessRuleError(
        `Not restored: the payment of ${formatMinorAmount(p.amountMinor, p.currency)} from ${formatDate(p.date)} is already used on another invoice. Reverse that payment or archive the other invoice first, then restore this again.`,
      )
  const paidOnInvoice = await used(s.bdPaymentAllocations.invoiceId, invoiceIds)
  for (const i of invoices)
    if ((paidOnInvoice.get(i.id) ?? 0) > i.amountMinor)
      throw new BusinessRuleError(
        `Not restored: invoice ${i.number} would be paid more than its total, because another payment was put on it. Reverse or archive the other payment first, then restore this again.`,
      )
}

/**
 * Restores an archived BD record (Admin only: records:archive, same as archiving).
 *
 * Restoring an ancestor EXPLICITLY (the company / enquiry / quotation / work order itself, or a payment
 * with its reversal) brings back its WHOLE archived chain, whenever each child was archived. Matching
 * only identical archived_at stranded children in production: a child archived first keeps its earlier
 * timestamp when the parent is archived later (the archive cascade leaves already-archived rows alone),
 * so restoring the company restored only the company. An explicit ancestor restore is a deliberate
 * "bring this chain back", so every archived descendant in the chain comes back with it.
 *
 * The Archived tab also lists every cascade row, so restoring a CHILD whose ancestors were archived in
 * that same action (identical archived_at) restores from the highest such ancestor, limited to that
 * action's cascade — it must not fail with "restore the parent first" for a record the tab itself
 * offers, and it must not resurrect separately archived siblings. A parent archived in a separate
 * action still blocks a child restore: resurrecting it silently would undo a deliberate archive, and
 * the child must not reappear under a hidden parent; restoring that parent explicitly then brings
 * the whole chain back. Nothing else changes, and the audit log records the restore cascade counts.
 */
async function _restoreBdRecord(input: { kind: BdArchiveKind; id: string }): Promise<BdRestoreResult> {
  const me = await requirePermission("records:archive")
  const { kind, id } = restoreInput.parse(input)
  if (!archiveSchemaReady())
    throw new BusinessRuleError("Restoring is not available yet: a database update (migration 0056) is still pending. Nothing was changed.")
  const db = getUserDb()
  const now = new Date()
  const clear = { archivedAt: null, archivedBy: null, archiveReason: null }
  const counts: BdArchiveResult["archived"] = { companies: 0, enquiries: 0, quotations: 0, workOrders: 0, invoices: 0, payments: 0 }
  return db.transaction(async (tx) => {
    const primary = {
      company: s.bdCompanies,
      enquiry: s.bdEnquiries,
      quotation: s.bdQuotations,
      workOrder: s.bdWorkOrders,
      invoice: s.bdInvoices,
      payment: s.bdPayments,
    }[kind]
    const [row] = await tx.select({ id: primary.id, archivedAt: primary.archivedAt }).from(primary).where(eq(primary.id, id)).for("update")
    if (!row) throw new BusinessRuleError(`This ${BD_ARCHIVE_LABEL[kind]} was not found.`)
    if (!row.archivedAt) throw new BusinessRuleError(`This ${BD_ARCHIVE_LABEL[kind]} is not archived.`)
    const at = row.archivedAt

    // Full ancestor chain, top-down (company first). Invoice ancestors come through its work order.
    type Ancestor = {
      kind: BdArchiveKind
      label: string
      table: typeof s.bdCompanies | typeof s.bdEnquiries | typeof s.bdQuotations | typeof s.bdWorkOrders
      id: string | null
    }
    const parents: Ancestor[] = []
    if (kind === "enquiry") {
      const [r] = await tx.select({ companyId: s.bdEnquiries.companyId }).from(s.bdEnquiries).where(eq(s.bdEnquiries.id, id))
      parents.push({ kind: "company", label: "company", table: s.bdCompanies, id: r?.companyId ?? null })
    } else if (kind === "quotation") {
      const [r] = await tx
        .select({ companyId: s.bdQuotations.companyId, enquiryId: s.bdQuotations.enquiryId })
        .from(s.bdQuotations)
        .where(eq(s.bdQuotations.id, id))
      parents.push(
        { kind: "company", label: "company", table: s.bdCompanies, id: r?.companyId ?? null },
        { kind: "enquiry", label: "enquiry", table: s.bdEnquiries, id: r?.enquiryId ?? null },
      )
    } else if (kind === "workOrder") {
      const [r] = await tx
        .select({ companyId: s.bdWorkOrders.companyId, enquiryId: s.bdWorkOrders.enquiryId, quotationId: s.bdWorkOrders.quotationId })
        .from(s.bdWorkOrders)
        .where(eq(s.bdWorkOrders.id, id))
      parents.push(
        { kind: "company", label: "company", table: s.bdCompanies, id: r?.companyId ?? null },
        { kind: "enquiry", label: "enquiry", table: s.bdEnquiries, id: r?.enquiryId ?? null },
        { kind: "quotation", label: "quotation", table: s.bdQuotations, id: r?.quotationId ?? null },
      )
    } else if (kind === "invoice") {
      const [r] = await tx
        .select({
          companyId: s.bdInvoices.companyId,
          workOrderId: s.bdInvoices.workOrderId,
          enquiryId: s.bdWorkOrders.enquiryId,
          quotationId: s.bdWorkOrders.quotationId,
        })
        .from(s.bdInvoices)
        .innerJoin(s.bdWorkOrders, eq(s.bdWorkOrders.id, s.bdInvoices.workOrderId))
        .where(eq(s.bdInvoices.id, id))
      parents.push(
        { kind: "company", label: "company", table: s.bdCompanies, id: r?.companyId ?? null },
        { kind: "enquiry", label: "enquiry", table: s.bdEnquiries, id: r?.enquiryId ?? null },
        { kind: "quotation", label: "quotation", table: s.bdQuotations, id: r?.quotationId ?? null },
        { kind: "workOrder", label: "work order", table: s.bdWorkOrders, id: r?.workOrderId ?? null },
      )
    } else if (kind === "payment") {
      const [r] = await tx
        .select({ companyId: s.bdPayments.companyId, reversesPaymentId: s.bdPayments.reversesPaymentId })
        .from(s.bdPayments)
        .where(eq(s.bdPayments.id, id))
      if (r?.reversesPaymentId)
        throw new BusinessRuleError(
          "This row is a payment reversal. Restore the original payment instead; its reversal is restored with it.",
        )
      parents.push({ kind: "company", label: "company", table: s.bdCompanies, id: r?.companyId ?? null })
    }
    // Sequential ancestor checks (one pooled connection). Same archived_at = same archive action:
    // restore from the highest such ancestor so any row offered in the Archived tab can be restored.
    // A separately archived ancestor blocks, naming the first one to restore.
    let rootKind: BdArchiveKind = kind
    let rootId = id
    for (const p of parents) {
      if (!p.id) continue
      const [parent] = await tx.select({ archivedAt: p.table.archivedAt }).from(p.table).where(eq(p.table.id, p.id)).for("update")
      if (!parent?.archivedAt) continue
      if (parent.archivedAt.getTime() !== at.getTime())
        throw new BusinessRuleError(
          `This ${BD_ARCHIVE_LABEL[kind]} belongs to an archived ${p.label} that was archived separately. Restore the ${p.label} first; records archived with it come back too.`,
        )
      if (rootKind === kind) {
        rootKind = p.kind
        rootId = p.id
      }
    }

    // Explicit ancestor restore (root is the record the admin asked for): the whole archived chain
    // comes back, whatever archived_at each descendant carries. Promoted child restore (root is a
    // same-action ancestor): only that action's cascade (identical archived_at) comes back.
    const wholeChain = rootId === id
    const restoredIds: string[] = []
    const restoreWhere = async (
      table:
        | typeof s.bdCompanies
        | typeof s.bdEnquiries
        | typeof s.bdQuotations
        | typeof s.bdWorkOrders
        | typeof s.bdInvoices
        | typeof s.bdPayments,
      where: ReturnType<typeof and>,
      withUpdatedAt: boolean,
    ) => {
      const rows = await tx
        // Cast only for typing (see archive).
        .update(table as typeof s.bdCompanies)
        .set(withUpdatedAt ? { ...clear, updatedAt: now } : clear)
        .where(and(where, wholeChain ? isNotNull(table.archivedAt) : eq(table.archivedAt, at)))
        .returning({ id: table.id })
      restoredIds.push(...rows.map((r) => r.id))
      return rows.length
    }
    const idsOf = async (table: typeof s.bdEnquiries | typeof s.bdQuotations | typeof s.bdWorkOrders, where: ReturnType<typeof and>) =>
      (await tx.select({ id: table.id }).from(table).where(where)).map((r) => r.id)

    // Same chain resolution as archiving, from the restore root.
    let enquiryIds: string[] = []
    let quotationIds: string[] = []
    let workOrderIds: string[] = []
    if (rootKind === "company") {
      enquiryIds = await idsOf(s.bdEnquiries, eq(s.bdEnquiries.companyId, rootId))
      quotationIds = await idsOf(s.bdQuotations, eq(s.bdQuotations.companyId, rootId))
      workOrderIds = await idsOf(s.bdWorkOrders, eq(s.bdWorkOrders.companyId, rootId))
    } else if (rootKind === "enquiry") {
      enquiryIds = [rootId]
      quotationIds = await idsOf(s.bdQuotations, eq(s.bdQuotations.enquiryId, rootId))
      workOrderIds = await idsOf(s.bdWorkOrders, eq(s.bdWorkOrders.enquiryId, rootId))
    } else if (rootKind === "quotation") {
      quotationIds = [rootId]
      workOrderIds = await idsOf(s.bdWorkOrders, eq(s.bdWorkOrders.quotationId, rootId))
    } else if (rootKind === "workOrder") {
      workOrderIds = [rootId]
    }

    if (rootKind === "company") counts.companies = await restoreWhere(s.bdCompanies, eq(s.bdCompanies.id, rootId), true)
    if (enquiryIds.length) counts.enquiries = await restoreWhere(s.bdEnquiries, inArray(s.bdEnquiries.id, enquiryIds), true)
    if (quotationIds.length) counts.quotations = await restoreWhere(s.bdQuotations, inArray(s.bdQuotations.id, quotationIds), true)
    if (workOrderIds.length) counts.workOrders = await restoreWhere(s.bdWorkOrders, inArray(s.bdWorkOrders.id, workOrderIds), true)
    if (rootKind === "invoice") counts.invoices = await restoreWhere(s.bdInvoices, eq(s.bdInvoices.id, rootId), false)
    else if (workOrderIds.length) counts.invoices = await restoreWhere(s.bdInvoices, inArray(s.bdInvoices.workOrderId, workOrderIds), false)
    if (rootKind === "company") counts.payments = await restoreWhere(s.bdPayments, eq(s.bdPayments.companyId, rootId), false)
    else if (rootKind === "payment")
      counts.payments =
        (await restoreWhere(s.bdPayments, eq(s.bdPayments.id, rootId), false)) +
        (await restoreWhere(s.bdPayments, eq(s.bdPayments.reversesPaymentId, rootId), false))

    await assertRestoredMoneyFits(tx, restoredIds)

    await audit(tx, me, `${rootKind}.restore`, `bd_${rootKind === "workOrder" ? "work_order" : rootKind}`, rootId, {
      cascade: counts,
      ...(rootId !== id ? { requestedKind: kind, requestedId: id } : {}),
    })
    return { kind: rootKind, id: rootId, archived: counts, restored: counts, restoredIds }
  })
}

export type BdDeleteResult = {
  kind: BdArchiveKind
  id: string
  /** How many records were permanently deleted, including cascade children. */
  deleted: BdArchiveResult["archived"]
  /** Every main record deleted, so the Archived list can drop the whole cascade at once. */
  deletedIds: string[]
}

/**
 * Permanently deletes an ARCHIVED BD record and its archived chain (Admin only: records:archive, same as
 * archiving; migration 0057 adds the matching admin-only DELETE policies + a guard trigger that refuses to
 * delete a row that is not archived). This is the one irreversible BD action, for clearing QA/test records
 * for good: the UI asks for explicit confirmation first, and the audit log keeps a snapshot (title, archive
 * reason, cascade counts) after the rows are gone.
 *
 * Safety rules, all checked inside the transaction before anything is deleted:
 *  - the record itself must be archived (an active record can only be archived, never deleted);
 *  - every descendant in its chain must also be archived — an active child blocks the delete and is named,
 *    so a live record can never be taken out from under its parent (archive the chain first);
 *  - a payment reversal row cannot be deleted alone (delete the original; the reversal goes with it).
 * Payment allocations touching the deleted invoices/payments go too: archived allocations already count
 * nowhere, so no live balance changes. History/item/follow-up rows of the chain are deleted with it.
 */
async function _deleteArchivedBdRecord(input: { kind: BdArchiveKind; id: string }): Promise<BdDeleteResult> {
  const me = await requirePermission("records:archive")
  const { kind, id } = restoreInput.parse(input)
  if (!archiveSchemaReady())
    throw new BusinessRuleError("Deleting is not available yet: a database update (migration 0056) is still pending. Nothing was changed.")
  const db = getUserDb()
  const counts: BdArchiveResult["archived"] = { companies: 0, enquiries: 0, quotations: 0, workOrders: 0, invoices: 0, payments: 0 }
  return db.transaction(async (tx) => {
    const primary = {
      company: s.bdCompanies,
      enquiry: s.bdEnquiries,
      quotation: s.bdQuotations,
      workOrder: s.bdWorkOrders,
      invoice: s.bdInvoices,
      payment: s.bdPayments,
    }[kind]
    const [row] = await tx
      .select({ id: primary.id, archivedAt: primary.archivedAt, archiveReason: primary.archiveReason })
      .from(primary)
      .where(eq(primary.id, id))
      .for("update")
    if (!row) throw new BusinessRuleError(`This ${BD_ARCHIVE_LABEL[kind]} was not found.`)
    if (!row.archivedAt)
      throw new BusinessRuleError(
        `This ${BD_ARCHIVE_LABEL[kind]} is not archived. Archive it first; only archived records can be permanently deleted.`,
      )
    if (kind === "payment") {
      const [payment] = await tx
        .select({ reversesPaymentId: s.bdPayments.reversesPaymentId })
        .from(s.bdPayments)
        .where(eq(s.bdPayments.id, id))
      if (payment?.reversesPaymentId)
        throw new BusinessRuleError("This row is a payment reversal. Delete the original payment instead; its reversal is deleted with it.")
    }
    // Title for the audit snapshot (the rows themselves are about to go).
    const title =
      kind === "company"
        ? (await tx.select({ v: s.bdCompanies.name }).from(s.bdCompanies).where(eq(s.bdCompanies.id, id)))[0]?.v
        : kind === "enquiry"
          ? (
              await tx
                .select({ v: s.bdCompanies.name })
                .from(s.bdEnquiries)
                .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdEnquiries.companyId))
                .where(eq(s.bdEnquiries.id, id))
            )[0]?.v
          : kind === "quotation"
            ? (await tx.select({ v: s.bdQuotations.quoteNumber }).from(s.bdQuotations).where(eq(s.bdQuotations.id, id)))[0]?.v
            : kind === "workOrder"
              ? (await tx.select({ v: s.bdWorkOrders.orderNumber }).from(s.bdWorkOrders).where(eq(s.bdWorkOrders.id, id)))[0]?.v
              : kind === "invoice"
                ? (await tx.select({ v: s.bdInvoices.invoiceNumber }).from(s.bdInvoices).where(eq(s.bdInvoices.id, id)))[0]?.v
                : (
                    await tx
                      .select({ v: s.bdCompanies.name })
                      .from(s.bdPayments)
                      .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdPayments.companyId))
                      .where(eq(s.bdPayments.id, id))
                  )[0]?.v

    const idsOf = async (
      table: typeof s.bdEnquiries | typeof s.bdQuotations | typeof s.bdWorkOrders | typeof s.bdInvoices | typeof s.bdPayments,
      where: ReturnType<typeof and>,
    ) => (await tx.select({ id: table.id }).from(table).where(where)).map((r) => r.id)

    // Same chain resolution as archiving.
    let enquiryIds: string[] = []
    let quotationIds: string[] = []
    let workOrderIds: string[] = []
    let invoiceIds: string[] = []
    let paymentIds: string[] = []
    if (kind === "company") {
      enquiryIds = await idsOf(s.bdEnquiries, eq(s.bdEnquiries.companyId, id))
      quotationIds = await idsOf(s.bdQuotations, eq(s.bdQuotations.companyId, id))
      workOrderIds = await idsOf(s.bdWorkOrders, eq(s.bdWorkOrders.companyId, id))
      invoiceIds = await idsOf(s.bdInvoices, eq(s.bdInvoices.companyId, id))
      paymentIds = await idsOf(s.bdPayments, eq(s.bdPayments.companyId, id))
    } else if (kind === "enquiry") {
      enquiryIds = [id]
      quotationIds = await idsOf(s.bdQuotations, eq(s.bdQuotations.enquiryId, id))
      workOrderIds = await idsOf(s.bdWorkOrders, eq(s.bdWorkOrders.enquiryId, id))
      if (workOrderIds.length) invoiceIds = await idsOf(s.bdInvoices, inArray(s.bdInvoices.workOrderId, workOrderIds))
    } else if (kind === "quotation") {
      quotationIds = [id]
      workOrderIds = await idsOf(s.bdWorkOrders, eq(s.bdWorkOrders.quotationId, id))
      if (workOrderIds.length) invoiceIds = await idsOf(s.bdInvoices, inArray(s.bdInvoices.workOrderId, workOrderIds))
    } else if (kind === "workOrder") {
      workOrderIds = [id]
      invoiceIds = await idsOf(s.bdInvoices, eq(s.bdInvoices.workOrderId, id))
    } else if (kind === "invoice") {
      invoiceIds = [id]
    } else if (kind === "payment") {
      paymentIds = [id, ...(await idsOf(s.bdPayments, eq(s.bdPayments.reversesPaymentId, id)))]
    }

    // Every row in the chain must be archived; an active descendant blocks the whole delete.
    const chain: {
      label: string
      table:
        | typeof s.bdCompanies
        | typeof s.bdEnquiries
        | typeof s.bdQuotations
        | typeof s.bdWorkOrders
        | typeof s.bdInvoices
        | typeof s.bdPayments
      ids: string[]
    }[] = [
      { label: "enquiries", table: s.bdEnquiries, ids: enquiryIds },
      { label: "quotations", table: s.bdQuotations, ids: quotationIds },
      { label: "work orders", table: s.bdWorkOrders, ids: workOrderIds },
      { label: "invoices", table: s.bdInvoices, ids: invoiceIds },
      { label: "payments", table: s.bdPayments, ids: paymentIds },
    ]
    for (const part of chain) {
      if (!part.ids.length) continue
      const active = await tx
        .select({ id: part.table.id })
        .from(part.table as typeof s.bdCompanies)
        .where(and(inArray(part.table.id, part.ids), isNull(part.table.archivedAt)))
      if (active.length)
        throw new BusinessRuleError(
          `This ${BD_ARCHIVE_LABEL[kind]} still has ${active.length} active ${part.label}. Archive the whole chain first, then delete it permanently. Nothing was deleted.`,
        )
    }

    const del = async (table: { id: AnyColumn }, where: ReturnType<typeof and> | undefined) => {
      if (!where) return 0
      // Cast only for typing: every table here is deleted by its id/FK columns.
      const rows = await tx
        .delete(table as typeof s.bdCompanies)
        .where(where)
        .returning({ id: table.id as typeof s.bdCompanies.id })
      return rows.length
    }
    const inIds = (col: AnyColumn, ids: string[]) => (ids.length ? inArray(col, ids) : undefined)

    // Allocations first (reversal allocations before the allocations they reverse), then history/children,
    // then the chain bottom-up so no foreign key is ever violated.
    let allocations = 0
    const allocWhere = or(inIds(s.bdPaymentAllocations.paymentId, paymentIds), inIds(s.bdPaymentAllocations.invoiceId, invoiceIds))
    if (allocWhere) {
      allocations += await del(s.bdPaymentAllocations, and(allocWhere, isNotNull(s.bdPaymentAllocations.reversesAllocationId)))
      allocations += await del(s.bdPaymentAllocations, allocWhere)
    }
    if (kind === "company") await del(s.bdCompanyHistory, eq(s.bdCompanyHistory.companyId, id))
    if (enquiryIds.length) {
      await del(s.bdFollowUps, inArray(s.bdFollowUps.enquiryId, enquiryIds))
      await del(s.bdFollowUpTasks, inArray(s.bdFollowUpTasks.enquiryId, enquiryIds))
      await del(s.bdEnquiryHistory, inArray(s.bdEnquiryHistory.enquiryId, enquiryIds))
    }
    if (quotationIds.length) {
      await del(s.bdQuotationItems, inArray(s.bdQuotationItems.quotationId, quotationIds))
      await del(s.bdQuotationHistory, inArray(s.bdQuotationHistory.quotationId, quotationIds))
    }
    if (workOrderIds.length) await del(s.bdWorkHistory, inArray(s.bdWorkHistory.workOrderId, workOrderIds))

    if (paymentIds.length) {
      counts.payments = await del(s.bdPayments, and(inArray(s.bdPayments.id, paymentIds), isNotNull(s.bdPayments.reversesPaymentId)))
      counts.payments += await del(s.bdPayments, inArray(s.bdPayments.id, paymentIds))
    }
    if (invoiceIds.length) counts.invoices = await del(s.bdInvoices, inArray(s.bdInvoices.id, invoiceIds))
    if (workOrderIds.length) counts.workOrders = await del(s.bdWorkOrders, inArray(s.bdWorkOrders.id, workOrderIds))
    if (quotationIds.length) counts.quotations = await del(s.bdQuotations, inArray(s.bdQuotations.id, quotationIds))
    if (enquiryIds.length) counts.enquiries = await del(s.bdEnquiries, inArray(s.bdEnquiries.id, enquiryIds))
    if (kind === "company") counts.companies = await del(s.bdCompanies, eq(s.bdCompanies.id, id))

    // Before migration 0057 the runtime role has no DELETE policy on bd_* tables: deletes match nothing.
    // Refuse (rolling everything back) rather than report a delete that did not happen.
    const expected = {
      companies: kind === "company" ? 1 : 0,
      enquiries: enquiryIds.length,
      quotations: quotationIds.length,
      workOrders: workOrderIds.length,
      invoices: invoiceIds.length,
      payments: paymentIds.length,
    }
    if (Object.entries(expected).some(([k, n]) => counts[k as keyof typeof counts] !== n))
      throw new BusinessRuleError(
        "Permanent delete is not available yet: a database update (migration 0057) is still pending. Nothing was deleted — ask an administrator to apply the pending migration, then try again.",
      )

    await audit(tx, me, `${kind}.delete_permanent`, `bd_${kind === "workOrder" ? "work_order" : kind}`, id, {
      permanent: true,
      title: title ?? null,
      archivedAt: row.archivedAt.toISOString(),
      archiveReason: row.archiveReason,
      cascade: counts,
      allocations,
    })
    return {
      kind,
      id,
      deleted: counts,
      deletedIds: [...(kind === "company" ? [id] : []), ...enquiryIds, ...quotationIds, ...workOrderIds, ...invoiceIds, ...paymentIds],
    }
  })
}

export type ArchivedBdRow = {
  kind: BdArchiveKind
  id: string
  /** Company name, or the document number for quotations / work orders / invoices. */
  title: string
  /** Secondary line: company name, enquiry date, payment amount… */
  detail: string | null
  archivedAt: string
  archiveReason: string | null
  archivedBy: string | null
}

export const ARCHIVED_BD_PAGE_SIZE = 50

/**
 * Archived BD records, newest archive first, keyset-paged (cursor format of src/lib/pagination.ts). Each of the six
 * tables returns at most one page (+1) past the cursor; merging those sorted runs gives the exact next page.
 * Payment reversal rows are not listed: they are archived and restored with their original payment.
 */
async function _listArchivedBdRecords(cursor?: string | null): Promise<KeysetPage<ArchivedBdRow> & { schemaReady: boolean; total: number }> {
  await requireReadPermission("records:archive")
  const size = ARCHIVED_BD_PAGE_SIZE
  if (!archiveSchemaReady())
    return { rows: [], nextCursor: null, prevCursor: null, hasNext: false, hasPrev: false, pageSize: size, schemaReady: false, total: 0 }
  const { dir, cursor: cur } = parseDirCursor(cursor)
  const back = queryDescending(true, dir)
  const db = getUserDb()
  const keyed = (t: { archivedAt: AnyColumn; id: AnyColumn }) => ({
    where: and(isNotNull(t.archivedAt), keysetPredicate(t.archivedAt, t.id, cur, dir, true, "timestamptz")),
    order: back ? [desc(t.archivedAt), desc(t.id)] : [asc(t.archivedAt), asc(t.id)],
  })
  const common = <T extends { archivedAt: AnyColumn; archiveReason: AnyColumn; id: AnyColumn }>(t: T) => ({
    id: sql<string>`${t.id}::text`,
    archivedAt: sql<string>`${t.archivedAt}`.mapWith((v: unknown) => new Date(v as string)),
    ck: sql<string>`${t.archivedAt}::text`,
    archiveReason: sql<string | null>`${t.archiveReason}`,
    archivedBy: s.user.name,
  })
  type Raw = {
    kind: BdArchiveKind
    id: string
    title: string
    detail: string | null
    archivedAt: Date
    ck: string
    archiveReason: string | null
    archivedBy: string | null
  }
  const out: Raw[] = []

  {
    const k = keyed(s.bdCompanies)
    const rows = await db
      .select({ ...common(s.bdCompanies), title: s.bdCompanies.name })
      .from(s.bdCompanies)
      .leftJoin(s.user, eq(s.user.id, s.bdCompanies.archivedBy))
      .where(k.where)
      .orderBy(...k.order)
      .limit(size + 1)
    out.push(...rows.map((r) => ({ ...r, kind: "company" as const, detail: null })))
  }
  {
    const k = keyed(s.bdEnquiries)
    const rows = await db
      .select({ ...common(s.bdEnquiries), company: s.bdCompanies.name, enquiryDate: s.bdEnquiries.enquiryDate })
      .from(s.bdEnquiries)
      .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdEnquiries.companyId))
      .leftJoin(s.user, eq(s.user.id, s.bdEnquiries.archivedBy))
      .where(k.where)
      .orderBy(...k.order)
      .limit(size + 1)
    out.push(...rows.map((r) => ({ ...r, kind: "enquiry" as const, title: r.company, detail: `Enquiry of ${formatDate(r.enquiryDate)}` })))
  }
  {
    const k = keyed(s.bdQuotations)
    const rows = await db
      .select({ ...common(s.bdQuotations), title: s.bdQuotations.quoteNumber, company: s.bdCompanies.name })
      .from(s.bdQuotations)
      .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdQuotations.companyId))
      .leftJoin(s.user, eq(s.user.id, s.bdQuotations.archivedBy))
      .where(k.where)
      .orderBy(...k.order)
      .limit(size + 1)
    out.push(...rows.map((r) => ({ ...r, kind: "quotation" as const, detail: r.company })))
  }
  {
    const k = keyed(s.bdWorkOrders)
    const rows = await db
      .select({ ...common(s.bdWorkOrders), title: s.bdWorkOrders.orderNumber, company: s.bdCompanies.name })
      .from(s.bdWorkOrders)
      .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdWorkOrders.companyId))
      .leftJoin(s.user, eq(s.user.id, s.bdWorkOrders.archivedBy))
      .where(k.where)
      .orderBy(...k.order)
      .limit(size + 1)
    out.push(...rows.map((r) => ({ ...r, kind: "workOrder" as const, detail: r.company })))
  }
  {
    const k = keyed(s.bdInvoices)
    const rows = await db
      .select({ ...common(s.bdInvoices), title: s.bdInvoices.invoiceNumber, company: s.bdCompanies.name })
      .from(s.bdInvoices)
      .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdInvoices.companyId))
      .leftJoin(s.user, eq(s.user.id, s.bdInvoices.archivedBy))
      .where(k.where)
      .orderBy(...k.order)
      .limit(size + 1)
    out.push(...rows.map((r) => ({ ...r, kind: "invoice" as const, detail: r.company })))
  }
  {
    const k = keyed(s.bdPayments)
    const rows = await db
      .select({
        ...common(s.bdPayments),
        company: s.bdCompanies.name,
        paymentDate: s.bdPayments.paymentDate,
        amountMinor: s.bdPayments.amountMinor,
        currency: s.bdPayments.currency,
      })
      .from(s.bdPayments)
      .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdPayments.companyId))
      .leftJoin(s.user, eq(s.user.id, s.bdPayments.archivedBy))
      .where(and(k.where, isNull(s.bdPayments.reversesPaymentId)))
      .orderBy(...k.order)
      .limit(size + 1)
    out.push(
      ...rows.map((r) => ({
        ...r,
        kind: "payment" as const,
        title: r.company,
        detail: `Payment of ${formatMinorAmount(r.amountMinor, r.currency)} on ${formatDate(r.paymentDate)}`,
      })),
    )
  }

  const sign = back ? -1 : 1
  out.sort((a, b) => sign * (a.archivedAt.getTime() - b.archivedAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)))
  const page = finishKeysetPage(
    out.slice(0, size + 1),
    size,
    dir,
    !!cur,
    (r) => r.ck,
    (r) => r.id,
  )
  // How many there are on all pages; one page that holds everything needs no count.
  let total = page.rows.length
  if (cur || page.nextCursor) {
    total = 0
    for (const t of [s.bdCompanies, s.bdEnquiries, s.bdQuotations, s.bdWorkOrders, s.bdInvoices, s.bdPayments]) {
      const [c] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(t)
        .where(isNotNull(t.archivedAt))
      total += c.n
    }
  }
  return {
    ...page,
    total,
    rows: page.rows.map((r) => ({
      kind: r.kind,
      id: r.id,
      title: r.title,
      detail: r.detail,
      archivedAt: r.archivedAt.toISOString(),
      archiveReason: r.archiveReason,
      archivedBy: r.archivedBy,
    })),
    schemaReady: true,
  }
}

export const archiveBdRecord = bd(_archiveBdRecord)
export const restoreBdRecord = bd(_restoreBdRecord)
export const deleteArchivedBdRecord = bd(_deleteArchivedBdRecord)
export const listArchivedBdRecords = bd(_listArchivedBdRecords)
export const bdArchiveSchemaReady = bdRead("bdArchiveSchemaReady", _bdArchiveSchemaReady)
export const bdArchiveStatus = bd(_bdArchiveStatus)
