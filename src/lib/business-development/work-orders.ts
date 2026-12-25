/** Business Development: work orders. Public entry point remains ./service (barrel). */
import "server-only"
import { and, asc, count, desc, eq, ilike, lt, or, sql } from "drizzle-orm"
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
  stableKey,
} from "@/lib/pagination"
import { BusinessRuleError } from "./rules"
import {
  isoToday,
  clean,
  isoDate,
  audit,
  bd,
  bdRead,
  requirePermission,
  manage,
  PAGE_SIZE,
  HISTORY_PAGE_SIZE,
  diff,
  opt,
  companyCols,
  workOrderCols,
  invoiceCols,
  quotationCols,
  notArchived,
  invoicedOnWork,
  likePat,
  archiveInfo,
  assertActive,
} from "./shared"

const workInput = z.object({
  workOrderId: z.uuid(),
  status: z.enum(["Not Started", "In Progress", "On Hold", "Completed", "Cancelled"]),
  actualEndDate: z.union([z.literal(""), isoDate]).optional(),
})

async function _updateWorkStatus(input: {
  workOrderId: string
  status: (typeof import("./rules").WORK_STATUSES)[number]
  actualEndDate?: string
}) {
  const me = await requirePermission("bd:assigned:write")
  input = workInput.parse(input)
  const db = getUserDb()
  return db.transaction(async (tx) => {
    const [order] = await tx.select(workOrderCols).from(s.bdWorkOrders).where(eq(s.bdWorkOrders.id, input.workOrderId)).for("update")
    if (!order) throw new BusinessRuleError("Work order not found.")
    await assertActive("workOrder", order.id)
    if (me.role === "employee" && order.assigneeId !== me.id) throw new PermissionError()
    if (order.status === "Cancelled" || order.status === "Completed")
      throw new BusinessRuleError("Completed or cancelled work cannot be changed.")
    // Nothing changes (a repeated save, or only a note was added): no "In Progress → In Progress" line in the history.
    if (order.status === input.status) return true
    const actualEndDate = input.status === "Completed" ? input.actualEndDate || isoToday() : null
    await tx
      .update(s.bdWorkOrders)
      .set({ status: input.status, actualEndDate, updatedAt: new Date() })
      .where(eq(s.bdWorkOrders.id, order.id))
    await tx.insert(s.bdWorkHistory).values({
      organisationId: getCurrentOrgId()!,
      workOrderId: order.id,
      fromStatus: order.status,
      toStatus: input.status,
      actorId: me.id,
    })
    await audit(tx, me, "work.status", "bd_work_order", order.id, { from: order.status, to: input.status, actualEndDate })
    return true
  })
}

async function _workDetail(workOrderId: string) {
  const me = await requirePermission("bd:view"),
    db = getUserDb()
  if (!z.uuid().safeParse(workOrderId).success) return null
  const [work] = await db
    .select({ work: workOrderCols, company: companyCols, quote: quotationCols })
    .from(s.bdWorkOrders)
    .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdWorkOrders.companyId))
    .innerJoin(s.bdQuotations, eq(s.bdQuotations.id, s.bdWorkOrders.quotationId))
    .where(eq(s.bdWorkOrders.id, workOrderId))
  if (!work) return null
  if (me.role === "employee" && work.work.assigneeId !== me.id) throw new PermissionError()
  const invoices = await db
    .select(invoiceCols)
    .from(s.bdInvoices)
    .where(and(eq(s.bdInvoices.workOrderId, workOrderId), notArchived(s.bdInvoices.archivedAt)))
    .orderBy(desc(s.bdInvoices.invoiceDate))
  return { ...work, invoices, archive: await archiveInfo("workOrder", workOrderId) }
}

async function _listWork() {
  const me = await requirePermission("bd:view")
  return getUserDb()
    .select({ work: workOrderCols, company: companyCols })
    .from(s.bdWorkOrders)
    .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdWorkOrders.companyId))
    .where(
      and(
        notArchived(s.bdWorkOrders.archivedAt),
        notArchived(s.bdCompanies.archivedAt),
        me.role === "employee" ? eq(s.bdWorkOrders.assigneeId, me.id) : undefined,
      ),
    )
    .orderBy(desc(s.bdWorkOrders.createdAt))
    .limit(200)
}

const workUpdateInput = z.object({
  workOrderId: z.uuid(),
  assigneeId: z.string().max(64).optional(),
  startDate: z.union([z.literal(""), isoDate]).optional(),
  expectedEndDate: z.union([z.literal(""), isoDate]).optional(),
  description: z.string().max(4000).optional(),
})

async function _updateWorkOrder(input: z.input<typeof workUpdateInput>) {
  const me = await manage()
  const p = workUpdateInput.parse(input)
  if (p.startDate && p.expectedEndDate && p.expectedEndDate < p.startDate)
    throw new BusinessRuleError("Expected end date cannot be before the start date.")
  const db = getUserDb()
  return db.transaction(async (tx) => {
    const [order] = await tx.select(workOrderCols).from(s.bdWorkOrders).where(eq(s.bdWorkOrders.id, p.workOrderId)).for("update")
    if (!order) throw new BusinessRuleError("Work order not found.")
    await assertActive("workOrder", order.id)
    const next = {
      assigneeId: opt(p.assigneeId, (v) => clean(v, 64)),
      startDate: opt(p.startDate, (v) => v || null),
      expectedEndDate: opt(p.expectedEndDate, (v) => v || null),
      description: opt(p.description, (v) => clean(v)),
    }
    const start = next.startDate === undefined ? order.startDate : next.startDate,
      end = next.expectedEndDate === undefined ? order.expectedEndDate : next.expectedEndDate
    if (start && end && end < start) throw new BusinessRuleError("Expected end date cannot be before the start date.")
    if (next.assigneeId && next.assigneeId !== order.assigneeId) {
      const [assignee] = await tx
        .select({ id: s.user.id, banned: s.user.banned })
        .from(s.user)
        .where(and(eq(s.user.id, next.assigneeId), eq(s.user.role, "employee")))
      if (!assignee || assignee.banned) throw new BusinessRuleError("Choose an Employee account for assignment.")
    }
    const changes = diff(order as unknown as Record<string, unknown>, next)
    if (!Object.keys(changes).length) return { changed: false }
    const set = Object.fromEntries(Object.keys(changes).map((k) => [k, next[k as keyof typeof next]]))
    await tx
      .update(s.bdWorkOrders)
      .set({ ...set, updatedAt: new Date() })
      .where(eq(s.bdWorkOrders.id, order.id))
    await tx.insert(s.bdWorkHistory).values({
      organisationId: getCurrentOrgId()!,
      workOrderId: order.id,
      fromStatus: order.status,
      toStatus: order.status,
      note: `Updated: ${Object.keys(changes).join(", ")}`,
      actorId: me.id,
    })
    await audit(tx, me, "work.update", "bd_work_order", order.id, { changes })
    return { changed: true }
  })
}

async function _addWorkNote(workOrderId: string, note: string) {
  const me = await requirePermission("bd:assigned:write")
  workOrderId = z.uuid().parse(workOrderId)
  note = z.string().trim().min(1, "Write a progress note.").max(2000).parse(note)
  const db = getUserDb()
  return db.transaction(async (tx) => {
    const [order] = await tx.select(workOrderCols).from(s.bdWorkOrders).where(eq(s.bdWorkOrders.id, workOrderId)).for("update")
    if (!order) throw new BusinessRuleError("Work order not found.")
    await assertActive("workOrder", order.id)
    if (me.role === "employee" && order.assigneeId !== me.id) throw new PermissionError()
    const [row] = await tx
      .insert(s.bdWorkHistory)
      .values({ organisationId: getCurrentOrgId()!, workOrderId, fromStatus: order.status, toStatus: order.status, note, actorId: me.id })
      .returning()
    await tx.update(s.bdWorkOrders).set({ updatedAt: new Date() }).where(eq(s.bdWorkOrders.id, workOrderId))
    await audit(tx, me, "work.note", "bd_work_order", workOrderId, { historyId: row.id })
    return row
  })
}

async function _workHistory(workOrderId: string, cursor?: string | null) {
  await requirePermission("bd:view")
  const { dir, cursor: cur } = parseDirCursor(cursor)
  const t = s.bdWorkHistory,
    size = HISTORY_PAGE_SIZE,
    back = queryDescending(true, dir)
  const rows = await getUserDb()
    .select({ h: t, actor: s.user.name, ck: sql<string>`${t.changedAt}::text`, total: sql<number>`(select count(*)::int from bd_work_history where work_order_id = ${workOrderId})` })
    .from(t)
    .leftJoin(s.user, eq(s.user.id, t.actorId))
    .where(and(eq(t.workOrderId, z.uuid().parse(workOrderId)), keysetPredicate(t.changedAt, t.id, cur, dir, true, "timestamptz")))
    .orderBy(back ? desc(t.changedAt) : asc(t.changedAt), back ? desc(t.id) : asc(t.id))
    .limit(size + 1)
  // Total rides along so detail sub-lists read "Showing 1–25 of 40 records" like every main list,
  // not a bare range on one page and "on this page" on the next.
  return {
    ...finishKeysetPage(
      rows,
      size,
      dir,
      !!cur,
      (r) => r.ck,
      (r) => r.h.id,
    ),
    total: rows[0]?.total ?? 0,
  }
}

async function _workPage(opts: { search?: string; status?: string; page?: number; cursor?: string | null } = {}) {
  const me = await requirePermission("bd:view")
  const { dir, cursor: cur } = parseDirCursor(opts.cursor)
  const pattern = opts.search?.trim() ? likePat(opts.search) : null
  const db = getUserDb()
  const where = and(
    notArchived(s.bdWorkOrders.archivedAt),
    notArchived(s.bdCompanies.archivedAt),
    opts.status ? eq(s.bdWorkOrders.status, opts.status) : undefined,
    pattern ? or(ilike(s.bdCompanies.name, pattern), ilike(s.bdWorkOrders.orderNumber, pattern)) : undefined,
    me.role === "employee" ? eq(s.bdWorkOrders.assigneeId, me.id) : undefined,
  )
  const [{ total }] = await db
    .select({ total: count() })
    .from(s.bdWorkOrders)
    .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdWorkOrders.companyId))
    .where(where)
  const size = PAGE_SIZE
  const keyset = keysetPredicate(s.bdWorkOrders.createdAt, s.bdWorkOrders.id, cur, dir, true, "timestamptz")
  const rows = await db
    .select({
      work: workOrderCols,
      company: companyCols,
      assignee: s.user.name,
      remainingMinor: sql<number>`(${s.bdWorkOrders.agreedAmountMinor} - ${invoicedOnWork(s.bdWorkOrders.id)})::float8`.mapWith(Number),
      ck: sql<string>`${s.bdWorkOrders.createdAt}::text`,
    })
    .from(s.bdWorkOrders)
    .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdWorkOrders.companyId))
    .leftJoin(s.user, eq(s.user.id, s.bdWorkOrders.assigneeId))
    .where(and(where, keyset))
    .orderBy(
      queryDescending(true, dir) ? desc(s.bdWorkOrders.createdAt) : asc(s.bdWorkOrders.createdAt),
      queryDescending(true, dir) ? desc(s.bdWorkOrders.id) : asc(s.bdWorkOrders.id),
    )
    .limit(size + 1)
  return {
    ...finishKeysetPage(
      rows,
      size,
      dir,
      !!cur,
      (r) => r.ck,
      (r) => r.work.id,
    ),
    total: Number(total),
    page: 1,
  }
}

async function _listWorkCursor(cursorRaw: string | null | undefined, pageSize = 50) {
  const me = await requirePermission("bd:view")
  const db = getUserDb()
  const cur = decodeCursor(cursorRaw ?? null)
  // orderBy desc createdAt, desc id; keyset: (createdAt,id) < (k,id)
  const keyset = cur
    ? or(lt(s.bdWorkOrders.createdAt, new Date(cur.k)), and(eq(s.bdWorkOrders.createdAt, new Date(cur.k)), lt(s.bdWorkOrders.id, cur.id)))
    : undefined
  const size = clampPageSize(pageSize, 50, 100)
  const rows = await db
    .select({ work: workOrderCols, company: companyCols })
    .from(s.bdWorkOrders)
    .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdWorkOrders.companyId))
    .where(
      and(
        notArchived(s.bdWorkOrders.archivedAt),
        notArchived(s.bdCompanies.archivedAt),
        me.role === "employee" ? eq(s.bdWorkOrders.assigneeId, me.id) : undefined,
        keyset,
      ),
    )
    .orderBy(desc(s.bdWorkOrders.createdAt), desc(s.bdWorkOrders.id))
    .limit(size + 1)
  return splitCursorPage(
    rows,
    size,
    (r) => stableKey(r.work.createdAt),
    (r) => r.work.id,
  )
}

export const listWorkCursor = bdRead("listWorkCursor", _listWorkCursor)
export const updateWorkStatus = bd(_updateWorkStatus)
export const workDetail = bdRead("workDetail", _workDetail)
export const listWork = bdRead("listWork", _listWork)
export const updateWorkOrder = bd(_updateWorkOrder)
export const addWorkNote = bd(_addWorkNote)
export const workHistory = bdRead("workHistory", _workHistory)
export const workPage = bdRead("workPage", _workPage)
