/** Business Development: archiving (soft delete, migration 0056). Public entry point remains ./service (barrel). */
import "server-only"
import { and, eq, inArray, isNull } from "drizzle-orm"
import { getUserDb } from "@/db/rls"
import { z } from "zod"
import * as s from "@/db/schema"
import { BusinessRuleError } from "./rules"
import { archiveSchemaReady, audit, bd, bdRead, requirePermission, BD_ARCHIVE_LABEL, type BdArchiveKind } from "./shared"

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
    const [row] = await tx.select({ id: primary.id, archivedAt: primary.archivedAt }).from(primary).where(eq(primary.id, id)).for("update")
    if (!row) throw new BusinessRuleError(`This ${BD_ARCHIVE_LABEL[kind]} was not found.`)
    if (row.archivedAt) throw new BusinessRuleError(`This ${BD_ARCHIVE_LABEL[kind]} is already archived.`)
    if (kind === "payment") {
      const [payment] = await tx
        .select({ reversesPaymentId: s.bdPayments.reversesPaymentId })
        .from(s.bdPayments)
        .where(eq(s.bdPayments.id, id))
      if (payment?.reversesPaymentId)
        throw new BusinessRuleError(
          "This row is a payment reversal. Archive the original payment instead; its reversal is archived with it.",
        )
    }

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
    const idsOf = async (table: typeof s.bdEnquiries | typeof s.bdQuotations | typeof s.bdWorkOrders, where: ReturnType<typeof and>) =>
      (await tx.select({ id: table.id }).from(table).where(where)).map((r) => r.id)

    // Resolve the chain top-down; each level also covers records archived individually earlier
    // (their children may still be active and must leave the lists too).
    let enquiryIds: string[] = []
    let quotationIds: string[] = []
    let workOrderIds: string[] = []
    if (kind === "company") {
      enquiryIds = await idsOf(s.bdEnquiries, eq(s.bdEnquiries.companyId, id))
      quotationIds = await idsOf(s.bdQuotations, eq(s.bdQuotations.companyId, id))
      workOrderIds = await idsOf(s.bdWorkOrders, eq(s.bdWorkOrders.companyId, id))
    } else if (kind === "enquiry") {
      enquiryIds = [id]
      quotationIds = await idsOf(s.bdQuotations, eq(s.bdQuotations.enquiryId, id))
      workOrderIds = await idsOf(s.bdWorkOrders, eq(s.bdWorkOrders.enquiryId, id))
    } else if (kind === "quotation") {
      quotationIds = [id]
      workOrderIds = await idsOf(s.bdWorkOrders, eq(s.bdWorkOrders.quotationId, id))
    } else if (kind === "workOrder") {
      workOrderIds = [id]
    }

    if (kind === "company") counts.companies = (await archiveWhere(s.bdCompanies, eq(s.bdCompanies.id, id), true)).length
    if (enquiryIds.length) counts.enquiries = (await archiveWhere(s.bdEnquiries, inArray(s.bdEnquiries.id, enquiryIds), true)).length
    if (quotationIds.length) counts.quotations = (await archiveWhere(s.bdQuotations, inArray(s.bdQuotations.id, quotationIds), true)).length
    if (workOrderIds.length) counts.workOrders = (await archiveWhere(s.bdWorkOrders, inArray(s.bdWorkOrders.id, workOrderIds), true)).length
    if (kind === "invoice") counts.invoices = (await archiveWhere(s.bdInvoices, eq(s.bdInvoices.id, id), false)).length
    else if (workOrderIds.length)
      counts.invoices = (await archiveWhere(s.bdInvoices, inArray(s.bdInvoices.workOrderId, workOrderIds), false)).length
    if (kind === "company") counts.payments = (await archiveWhere(s.bdPayments, eq(s.bdPayments.companyId, id), false)).length
    else if (kind === "payment")
      counts.payments =
        (await archiveWhere(s.bdPayments, inArray(s.bdPayments.id, [id]), false)).length +
        (await archiveWhere(s.bdPayments, eq(s.bdPayments.reversesPaymentId, id), false)).length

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

export const archiveBdRecord = bd(_archiveBdRecord)
export const bdArchiveSchemaReady = bdRead("bdArchiveSchemaReady", _bdArchiveSchemaReady)
