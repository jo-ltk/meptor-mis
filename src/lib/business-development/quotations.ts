/** Business Development: quotations. Public entry point remains ./service (barrel). */
import "server-only"
import { and, asc, count, desc, eq, inArray, lt, or } from "drizzle-orm"
import { getCurrentOrgId, getUserDb } from "@/db/rls"
import { z } from "zod"
import * as s from "@/db/schema"
import { PermissionError } from "@/lib/session"
import {
  clampPageSize,
  decodeCursor,
  finishKeysetPage,
  keysetPredicate,
  parseDirCursor,
  queryDescending,
  splitCursorPage,
} from "@/lib/pagination"
import { createdRecentlyBy, same, submissionInfo, type SubmissionInput } from "./submission-retry"
import { BusinessRuleError, computeQuoteTotals, parseMinorAmount, parseNonNegativeMinorAmount, parseQuantity, parseTaxRate } from "./rules"
import {
  isoToday,
  currencyCode,
  clean,
  isoDate,
  settingId,
  audit,
  bd,
  bdRead,
  requirePermission,
  manage,
  PAGE_SIZE,
  companyCols,
  enquiryCols,
  quotationCols,
  workOrderCols,
  type WorkOrderRow,
  notArchived,
  archiveInfo,
  assertActive,
  insertBdRow,
} from "./shared"

const quoteItemInput = z.object({
  description: z.string().max(500),
  quantity: z.string().max(20),
  unitPrice: z.string().max(32),
  discount: z.string().max(32).optional(),
  taxRate: z.string().max(10).optional(),
})

const quoteInput = z.object({
  enquiryId: z.uuid(),
  quoteDate: isoDate,
  validUntil: z.union([z.literal(""), isoDate]).optional(),
  serviceTypeId: settingId,
  description: z.string().max(4000).optional(),
  amount: z.string().max(32).optional(),
  items: z.array(quoteItemInput).max(50).optional(),
  currency: z.string().regex(/^[A-Za-z]{3}$/),
})

const decisionInput = z.object({
  quotationId: z.uuid(),
  status: z.enum(["Sent", "Accepted", "Rejected", "Expired"]),
  reason: z.string().max(500).optional(),
})

async function _createQuotation(input: {
  enquiryId: string
  quoteDate: string
  validUntil?: string
  serviceTypeId?: string
  description?: string
  amount?: string
  items?: { description: string; quantity: string; unitPrice: string; discount?: string; taxRate?: string }[]
  currency: string
} & SubmissionInput) {
  const me = await manage()
  const submission = submissionInfo(input)
  input = quoteInput.parse(input)
  if (input.validUntil && input.validUntil < input.quoteDate)
    throw new BusinessRuleError("Valid-until date cannot be before the quotation date.")
  // Itemised quotation. A bare amount (older callers) becomes a single item of quantity 1, so every new quotation has items.
  const rawItems = (input.items ?? []).filter((x) => x.description.trim() || x.unitPrice.trim() || x.discount?.trim())
  const itemInputs = rawItems.length
    ? rawItems.map((x) => ({
        description: x.description,
        quantityMilli: parseQuantity(x.quantity || "1"),
        unitPriceMinor: parseNonNegativeMinorAmount(x.unitPrice),
        discountMinor: parseNonNegativeMinorAmount(x.discount ?? ""),
        taxRateBp: parseTaxRate(x.taxRate ?? ""),
      }))
    : input.amount
      ? [
          {
            description: clean(input.description, 500) ?? "Services as described",
            quantityMilli: 1000,
            unitPriceMinor: parseMinorAmount(input.amount),
            discountMinor: 0,
            taxRateBp: 0,
          },
        ]
      : []
  const totals = computeQuoteTotals(itemInputs)
  const amountMinor = totals.totalMinor
  const currency = currencyCode(input.currency)
  const db = getUserDb()
  return db.transaction(async (tx) => {
    const [enquiry] = await tx.select(enquiryCols).from(s.bdEnquiries).where(eq(s.bdEnquiries.id, input.enquiryId)).for("update")
    if (!enquiry || ["Closed - No Response", "Not Interested"].includes(enquiry.status))
      throw new BusinessRuleError("This enquiry cannot receive a quotation.")
    await assertActive("enquiry", enquiry.id)
    await assertActive("company", enquiry.companyId)
    const serviceTypeId = input.serviceTypeId ? Number(input.serviceTypeId) : enquiry.serviceTypeId,
      description = clean(input.description),
      validUntil = input.validUntil || null
    if (submission.retry) {
      // Same form pressed Save again (usually after the save timeout): return the quotation the first attempt saved
      // instead of numbering a second one. The enquiry row lock above makes an overlapping retry wait for that save.
      const [saved] = await tx
        .select(quotationCols)
        .from(s.bdQuotations)
        .where(
          and(
            eq(s.bdQuotations.enquiryId, enquiry.id),
            eq(s.bdQuotations.quoteDate, input.quoteDate),
            same(s.bdQuotations.validUntil, validUntil),
            same(s.bdQuotations.serviceTypeId, serviceTypeId),
            same(s.bdQuotations.description, description),
            eq(s.bdQuotations.amountMinor, amountMinor),
            eq(s.bdQuotations.subtotalMinor, totals.subtotalMinor),
            eq(s.bdQuotations.discountMinor, totals.discountMinor),
            eq(s.bdQuotations.taxMinor, totals.taxMinor),
            eq(s.bdQuotations.currency, currency),
            createdRecentlyBy(s.bdQuotations, me.id),
          ),
        )
        .orderBy(desc(s.bdQuotations.createdAt))
        .limit(1)
      if (saved) return saved
    }
    const [company] = await tx.select(companyCols).from(s.bdCompanies).where(eq(s.bdCompanies.id, enquiry.companyId))
    const quoteNumber = `QT-${input.quoteDate.slice(0, 4)}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`
    const quote = await insertBdRow(tx, s.bdQuotations, quotationCols, {
      organisationId: getCurrentOrgId()!,
      quoteNumber,
      companyId: enquiry.companyId,
      enquiryId: enquiry.id,
      serviceTypeId,
      quoteDate: input.quoteDate,
      validUntil,
      description,
      amountMinor,
      subtotalMinor: totals.subtotalMinor,
      discountMinor: totals.discountMinor,
      taxMinor: totals.taxMinor,
      currency,
      status: "Draft",
      createdBy: me.id,
    })
    await tx.insert(s.bdQuotationItems).values(
      totals.lines.map((l, i) => ({
        organisationId: getCurrentOrgId()!,
        quotationId: quote.id,
        lineNo: i + 1,
        description: l.description.slice(0, 500),
        quantityMilli: l.quantityMilli,
        unitPriceMinor: l.unitPriceMinor,
        discountMinor: l.discountMinor,
        taxRateBp: l.taxRateBp,
        grossMinor: l.grossMinor,
        taxMinor: l.taxMinor,
        totalMinor: l.totalMinor,
      })),
    )
    await tx.insert(s.bdQuotationHistory).values({
      organisationId: getCurrentOrgId()!,
      quotationId: quote.id,
      fromStatus: null,
      toStatus: "Draft",
      actorId: me.id,
      reason: "Created",
    })
    if (enquiry.status !== "Work Confirmed")
      await tx.update(s.bdEnquiries).set({ status: "Quoted", updatedAt: new Date() }).where(eq(s.bdEnquiries.id, enquiry.id))
    await audit(tx, me, "quotation.create", "bd_quotation", quote.id, {
      quoteNumber,
      companyId: company?.id,
      amountMinor,
      subtotalMinor: totals.subtotalMinor,
      discountMinor: totals.discountMinor,
      taxMinor: totals.taxMinor,
      items: totals.lines.length,
      currency,
      ...(submission.key ? { submissionKey: submission.key } : {}),
    })
    return quote
  })
}

async function _decideQuotation(input: { quotationId: string; status: "Sent" | "Accepted" | "Rejected" | "Expired"; reason?: string }) {
  const me = await manage()
  input = decisionInput.parse(input)
  const db = getUserDb()
  return db.transaction(async (tx) => {
    const [quote] = await tx.select(quotationCols).from(s.bdQuotations).where(eq(s.bdQuotations.id, input.quotationId)).for("update")
    if (!quote) throw new BusinessRuleError("Quotation not found.")
    await assertActive("quotation", quote.id)
    if (quote.status !== "Draft" && quote.status !== "Sent") throw new BusinessRuleError("This quotation has already been decided.")
    if (input.status === "Accepted" && quote.status !== "Sent") throw new BusinessRuleError("Send the quotation before accepting it.")
    if (input.status === "Accepted" && quote.validUntil && quote.validUntil < isoToday())
      throw new BusinessRuleError("This quotation's validity date has passed. Mark it Expired and issue a new quotation.")
    if ((input.status === "Rejected" || input.status === "Expired") && !input.reason?.trim())
      throw new BusinessRuleError("A reason is required to reject or expire a quotation.")
    await tx.update(s.bdQuotations).set({ status: input.status, updatedAt: new Date() }).where(eq(s.bdQuotations.id, quote.id))
    await tx.insert(s.bdQuotationHistory).values({
      organisationId: getCurrentOrgId()!,
      quotationId: quote.id,
      fromStatus: quote.status,
      toStatus: input.status,
      reason: clean(input.reason, 500),
      actorId: me.id,
    })
    let order: WorkOrderRow | undefined
    if (input.status === "Accepted") {
      const [enquiry] = await tx.select(enquiryCols).from(s.bdEnquiries).where(eq(s.bdEnquiries.id, quote.enquiryId)).for("update")
      if (!enquiry) throw new BusinessRuleError("Enquiry not found.")
      const orderNumber = `WO-${isoToday().slice(0, 4)}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`
      order = await insertBdRow(tx, s.bdWorkOrders, workOrderCols, {
        organisationId: getCurrentOrgId()!,
        orderNumber,
        companyId: quote.companyId,
        enquiryId: quote.enquiryId,
        quotationId: quote.id,
        description: quote.description,
        agreedAmountMinor: quote.amountMinor,
        currency: quote.currency,
        assigneeId: enquiry.assigneeId,
        status: "Not Started",
        createdBy: me.id,
      })
      await tx
        .insert(s.bdWorkHistory)
        .values({ organisationId: getCurrentOrgId()!, workOrderId: order.id, fromStatus: null, toStatus: "Not Started", actorId: me.id })
      await tx.update(s.bdEnquiries).set({ status: "Work Confirmed", updatedAt: new Date() }).where(eq(s.bdEnquiries.id, enquiry.id))
    }
    await audit(tx, me, "quotation.decision", "bd_quotation", quote.id, {
      from: quote.status,
      to: input.status,
      reason: clean(input.reason),
      workOrderId: order?.id ?? null,
      paymentCreated: false,
    })
    return { quote, order }
  })
}

async function _listQuotes() {
  const me = await requirePermission("bd:view")
  const db = getUserDb()
  const assigned =
    me.role === "employee"
      ? db
          .select({ id: s.bdEnquiries.id })
          .from(s.bdEnquiries)
          .where(and(eq(s.bdEnquiries.assigneeId, me.id), notArchived(s.bdEnquiries.archivedAt)))
      : null
  return db
    .select({ quote: quotationCols, company: companyCols })
    .from(s.bdQuotations)
    .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdQuotations.companyId))
    .where(
      and(
        notArchived(s.bdQuotations.archivedAt),
        notArchived(s.bdCompanies.archivedAt),
        assigned ? inArray(s.bdQuotations.enquiryId, assigned) : undefined,
      ),
    )
    .orderBy(desc(s.bdQuotations.quoteDate))
    .limit(200)
}

async function _quotationDetail(quotationId: string) {
  const me = await requirePermission("bd:view")
  quotationId = z.uuid().parse(quotationId)
  const db = getUserDb()
  const [row] = await db
    .select({ quote: quotationCols, company: companyCols, enquiry: enquiryCols })
    .from(s.bdQuotations)
    .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdQuotations.companyId))
    .innerJoin(s.bdEnquiries, eq(s.bdEnquiries.id, s.bdQuotations.enquiryId))
    .where(eq(s.bdQuotations.id, quotationId))
  if (!row) return null
  if (me.role === "employee" && row.enquiry.assigneeId !== me.id) throw new PermissionError()
  const items = await db
    .select()
    .from(s.bdQuotationItems)
    .where(eq(s.bdQuotationItems.quotationId, quotationId))
    .orderBy(asc(s.bdQuotationItems.lineNo))
  const history = await db
    .select({ h: s.bdQuotationHistory, actor: s.user.name })
    .from(s.bdQuotationHistory)
    .leftJoin(s.user, eq(s.user.id, s.bdQuotationHistory.actorId))
    .where(eq(s.bdQuotationHistory.quotationId, quotationId))
    .orderBy(asc(s.bdQuotationHistory.changedAt))
  const [work] = await db
    .select(workOrderCols)
    .from(s.bdWorkOrders)
    .where(and(eq(s.bdWorkOrders.quotationId, quotationId), notArchived(s.bdWorkOrders.archivedAt)))
  return { ...row, items, history, work: work ?? null, archive: await archiveInfo("quotation", quotationId) }
}

async function _quotePage(opts: { status?: string; page?: number; cursor?: string | null } = {}) {
  const me = await requirePermission("bd:view")
  const { dir, cursor: cur } = parseDirCursor(opts.cursor)
  const db = getUserDb()
  const where = and(
    notArchived(s.bdQuotations.archivedAt),
    notArchived(s.bdEnquiries.archivedAt),
    opts.status ? eq(s.bdQuotations.status, opts.status) : undefined,
    me.role === "employee" ? eq(s.bdEnquiries.assigneeId, me.id) : undefined,
  )
  const [{ total }] = await db
    .select({ total: count() })
    .from(s.bdQuotations)
    .innerJoin(s.bdEnquiries, eq(s.bdEnquiries.id, s.bdQuotations.enquiryId))
    .where(where)
  const size = PAGE_SIZE
  const keyset = keysetPredicate(s.bdQuotations.quoteDate, s.bdQuotations.id, cur, dir, true, "date")
  const rows = await db
    .select({ quote: quotationCols, company: companyCols })
    .from(s.bdQuotations)
    .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdQuotations.companyId))
    .innerJoin(s.bdEnquiries, eq(s.bdEnquiries.id, s.bdQuotations.enquiryId))
    .where(and(where, keyset, notArchived(s.bdCompanies.archivedAt)))
    .orderBy(
      queryDescending(true, dir) ? desc(s.bdQuotations.quoteDate) : asc(s.bdQuotations.quoteDate),
      queryDescending(true, dir) ? desc(s.bdQuotations.id) : asc(s.bdQuotations.id),
    )
    .limit(size + 1)
  return {
    ...finishKeysetPage(
      rows,
      size,
      dir,
      !!cur,
      (r) => r.quote.quoteDate,
      (r) => r.quote.id,
    ),
    total: Number(total),
    page: 1,
  }
}

async function _listQuotesCursor(cursorRaw: string | null | undefined, pageSize = 50) {
  const me = await requirePermission("bd:view")
  const db = getUserDb()
  const cur = decodeCursor(cursorRaw ?? null)
  // orderBy desc quoteDate, desc id; keyset: (quoteDate,id) < (k,id)
  const keyset = cur
    ? or(lt(s.bdQuotations.quoteDate, cur.k), and(eq(s.bdQuotations.quoteDate, cur.k), lt(s.bdQuotations.id, cur.id)))
    : undefined
  const size = clampPageSize(pageSize, 50, 100)
  const assigned =
    me.role === "employee"
      ? db
          .select({ id: s.bdEnquiries.id })
          .from(s.bdEnquiries)
          .where(and(eq(s.bdEnquiries.assigneeId, me.id), notArchived(s.bdEnquiries.archivedAt)))
      : null
  const rows = await db
    .select({ quote: quotationCols, company: companyCols })
    .from(s.bdQuotations)
    .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdQuotations.companyId))
    .where(
      and(
        notArchived(s.bdQuotations.archivedAt),
        notArchived(s.bdCompanies.archivedAt),
        assigned ? inArray(s.bdQuotations.enquiryId, assigned) : undefined,
        keyset,
      ),
    )
    .orderBy(desc(s.bdQuotations.quoteDate), desc(s.bdQuotations.id))
    .limit(size + 1)
  return splitCursorPage(
    rows,
    size,
    (r) => r.quote.quoteDate,
    (r) => r.quote.id,
  )
}

export const listQuotesCursor = bdRead("listQuotesCursor", _listQuotesCursor)
export const createQuotation = bd(_createQuotation)
export const decideQuotation = bd(_decideQuotation)
export const listQuotes = bdRead("listQuotes", _listQuotes)
export const quotationDetail = bdRead("quotationDetail", _quotationDetail)
export const quotePage = bdRead("quotePage", _quotePage)
