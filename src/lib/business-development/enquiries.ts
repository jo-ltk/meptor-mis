/** Business Development: enquiries and follow-ups. Public entry point remains ./service (barrel). */
import "server-only"
import { and, asc, desc, eq, gt, gte, ilike, lt, lte, or, sql, type SQL } from "drizzle-orm"
import { getCurrentOrgId, getUserDb } from "@/db/rls"
import { z } from "zod"
import * as s from "@/db/schema"
import { can } from "@/lib/permissions"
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
import { createdRecentlyBy, RETRY_WINDOW_MINUTES, same, submissionInfo, type SubmissionInput } from "./submission-retry"
import { BusinessRuleError, ENQUIRY_STATUSES, statusAfterFollowUp, validateFollowUp, type FollowUpOutcome } from "./rules"
import {
  isoToday,
  clean,
  isoDate,
  phoneField,
  settingId,
  audit,
  bd,
  bdRead,
  requirePermission,
  manage,
  PAGE_SIZE,
  HISTORY_PAGE_SIZE,
  like,
  diff,
  opt,
  addDays,
  likePat,
  companyCols,
  enquiryCols,
  quotationCols,
  workOrderCols,
  notArchived,
  archiveInfo,
  assertActive,
  insertBdRow,
  recordEnquiryStatus,
  withoutKey,
  creatorName,
} from "./shared"
import { assignableEmployees, bdLookups } from "./settings"
import { inTurn } from "@/lib/in-turn"

const enquiryInput = z.object({
  companyId: z.uuid(),
  enquiryDate: isoDate,
  contact: z.string().max(180).optional(),
  phone: phoneField,
  email: z.union([z.literal(""), z.email()]).optional(),
  leadSourceId: settingId,
  serviceTypeId: settingId,
  description: z.string().trim().min(1).max(4000),
  assigneeId: z.string().max(64).optional(),
  priority: z.enum(["low", "normal", "high"]).optional(),
  notes: z.string().max(4000).optional(),
})

const followUpInput = z.object({
  enquiryId: z.uuid(),
  scheduledDate: z.union([z.literal(""), isoDate]).optional(),
  actualDate: isoDate,
  outcome: z.enum(["No Response", "Connected", "Callback Requested", "Interested", "Not Interested", "Other"]),
  notes: z.string().max(4000).optional(),
  nextAction: z.string().max(500).optional(),
  taskId: z.union([z.literal(""), z.uuid()]).optional(),
})

async function _listEnquiries(search = "") {
  const me = await requirePermission("bd:view")
  const db = getUserDb()
  const needle = search.trim()
  // Filter in SQL, before the limit: searching in JavaScript after LIMIT 300 silently dropped valid matches
  // that were older than the newest 300 enquiries (same for the employee scope).
  const pattern = needle ? `%${needle.replace(/[\\%_]/g, "\\$&")}%` : null
  return db
    .select({ enquiry: enquiryCols, company: companyCols, service: s.bdServiceTypes, source: s.bdLeadSources, assignee: s.user.name })
    .from(s.bdEnquiries)
    .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdEnquiries.companyId))
    .leftJoin(s.bdServiceTypes, eq(s.bdServiceTypes.id, s.bdEnquiries.serviceTypeId))
    .leftJoin(s.bdLeadSources, eq(s.bdLeadSources.id, s.bdEnquiries.leadSourceId))
    .leftJoin(s.user, eq(s.user.id, s.bdEnquiries.assigneeId))
    .where(
      and(
        notArchived(s.bdEnquiries.archivedAt),
        notArchived(s.bdCompanies.archivedAt),
        me.role === "employee" ? eq(s.bdEnquiries.assigneeId, me.id) : undefined,
        pattern
          ? or(ilike(s.bdCompanies.name, pattern), ilike(s.bdEnquiries.description, pattern), ilike(s.bdEnquiries.status, pattern))
          : undefined,
      ),
    )
    .orderBy(desc(s.bdEnquiries.enquiryDate))
    .limit(300)
}

async function _enquiryDetail(enquiryId: string) {
  const me = await requirePermission("bd:view")
  if (!z.uuid().safeParse(enquiryId).success) return null
  const db = getUserDb()
  const [enquiry] = await db
    .select({ ...enquiryCols, createdByName: creatorName(s.bdEnquiries.createdBy) })
    .from(s.bdEnquiries)
    .where(eq(s.bdEnquiries.id, enquiryId))
  if (!enquiry) return null
  if (me.role === "employee" && enquiry.assigneeId !== me.id) throw new PermissionError()
  // One after another: they share one transaction (see inTurn). The saving is statement count: lookups are one
  // UNION query, archive rides along.
  const [[company], followUps, tasks, quotes, { services, sources }, work, archive] = await inTurn(
    () => db.select(companyCols).from(s.bdCompanies).where(eq(s.bdCompanies.id, enquiry.companyId)),
    () => db.select().from(s.bdFollowUps).where(eq(s.bdFollowUps.enquiryId, enquiryId)).orderBy(asc(s.bdFollowUps.attemptNumber)),
    () => db.select().from(s.bdFollowUpTasks).where(eq(s.bdFollowUpTasks.enquiryId, enquiryId)).orderBy(asc(s.bdFollowUpTasks.scheduledDate)),
    () => db
      .select(quotationCols)
      .from(s.bdQuotations)
      .where(and(eq(s.bdQuotations.enquiryId, enquiryId), notArchived(s.bdQuotations.archivedAt)))
      .orderBy(desc(s.bdQuotations.quoteDate)),
    () => bdLookups(),
    () => db
      .select(workOrderCols)
      .from(s.bdWorkOrders)
      .where(and(eq(s.bdWorkOrders.enquiryId, enquiryId), notArchived(s.bdWorkOrders.archivedAt))),
    () => archiveInfo("enquiry", enquiryId),
  )
  return { enquiry, company, followUps, tasks, quotes, services, sources, work, archive }
}

async function _createEnquiry(
  input: {
    companyId: string
    enquiryDate: string
    contact?: string
    phone?: string
    email?: string
    leadSourceId?: string
    serviceTypeId?: string
    description?: string
    assigneeId?: string
    priority?: string
    notes?: string
  } & SubmissionInput,
) {
  const me = await manage()
  const submission = submissionInfo(input)
  input = enquiryInput.parse(input)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.enquiryDate)) throw new BusinessRuleError("Choose a valid enquiry date.")
  if (input.enquiryDate > isoToday()) throw new BusinessRuleError("Enquiry date can't be in the future.")
  if (!input.description?.trim()) throw new BusinessRuleError("Enquiry description is required.")
  const db = getUserDb()
  return db.transaction(async (tx) => {
    const [company] = await tx.select(companyCols).from(s.bdCompanies).where(eq(s.bdCompanies.id, input.companyId)).for("update")
    if (!company) throw new BusinessRuleError("Company not found.")
    await assertActive("company", company.id)
    const contact = clean(input.contact, 180),
      phone = clean(input.phone, 80),
      email = clean(input.email, 180)?.toLowerCase() ?? null,
      description = clean(input.description),
      notes = clean(input.notes)
    if (submission.retry) {
      // Same form pressed Save again (usually after the save timeout): return what the first attempt saved. The company
      // row lock above makes a retry that overlaps a still-running first save wait for it, then see its row.
      const [saved] = await tx
        .select(enquiryCols)
        .from(s.bdEnquiries)
        .where(
          and(
            eq(s.bdEnquiries.companyId, company.id),
            eq(s.bdEnquiries.enquiryDate, input.enquiryDate),
            same(s.bdEnquiries.contact, contact),
            same(s.bdEnquiries.phone, phone),
            same(s.bdEnquiries.email, email),
            same(s.bdEnquiries.description, description),
            same(s.bdEnquiries.notes, notes),
            createdRecentlyBy(s.bdEnquiries, me.id),
          ),
        )
        .orderBy(desc(s.bdEnquiries.createdAt))
        .limit(1)
      if (saved) return saved
    }
    if (input.assigneeId) {
      const [assignee] = await tx
        .select({ id: s.user.id, banned: s.user.banned })
        .from(s.user)
        .where(and(eq(s.user.id, input.assigneeId), eq(s.user.role, "employee")))
      if (!assignee || assignee.banned) throw new BusinessRuleError("Choose an Employee account for assignment.")
    }
    const row = await insertBdRow(tx, s.bdEnquiries, enquiryCols, {
      organisationId: getCurrentOrgId()!,
      companyId: company.id,
      enquiryDate: input.enquiryDate,
      contact,
      phone,
      email,
      leadSourceId: input.leadSourceId ? Number(input.leadSourceId) : null,
      serviceTypeId: input.serviceTypeId ? Number(input.serviceTypeId) : null,
      description,
      assigneeId: clean(input.assigneeId, 64),
      priority: ["low", "normal", "high"].includes(input.priority ?? "") ? input.priority! : "normal",
      status: "New",
      notes,
      createdBy: me.id,
    })
    await audit(tx, me, "enquiry.create", "bd_enquiry", row.id, {
      companyId: company.id,
      status: "New",
      ...(submission.key ? { submissionKey: submission.key } : {}),
    })
    return row
  })
}

async function _addFollowUp(input: {
  enquiryId: string
  scheduledDate?: string
  actualDate: string
  outcome: FollowUpOutcome
  notes?: string
  nextAction?: string
  taskId?: string
} & SubmissionInput) {
  const me = await requirePermission("bd:assigned:write")
  const submission = submissionInfo(input)
  input = followUpInput.parse(input)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.actualDate)) throw new BusinessRuleError("Choose a valid actual follow-up date.")
  if (input.actualDate > isoToday())
    throw new BusinessRuleError("A follow-up cannot be recorded with a future date. Schedule it as a next action instead.")
  const db = getUserDb()
  return db.transaction(async (tx) => {
    const [enquiry] = await tx.select(enquiryCols).from(s.bdEnquiries).where(eq(s.bdEnquiries.id, input.enquiryId)).for("update")
    if (!enquiry) throw new BusinessRuleError("Enquiry not found.")
    await assertActive("enquiry", enquiry.id)
    if (me.role === "employee" && enquiry.assigneeId !== me.id) throw new PermissionError()
    if (submission.retry) {
      // Same form sent again after a slow save (see submission-retry.ts): return the attempt the first one recorded. The
      // enquiry row lock above makes an overlapping retry wait for it. Before the rules below: the first save may already
      // have completed the task or changed the status.
      const [saved] = await tx
        .select()
        .from(s.bdFollowUps)
        .where(
          and(
            eq(s.bdFollowUps.enquiryId, enquiry.id),
            eq(s.bdFollowUps.performedBy, me.id),
            eq(s.bdFollowUps.actualDate, input.actualDate),
            eq(s.bdFollowUps.outcome, input.outcome),
            same(s.bdFollowUps.scheduledDate, input.scheduledDate || null),
            same(s.bdFollowUps.notes, clean(input.notes)),
            same(s.bdFollowUps.nextAction, clean(input.nextAction, 500)),
            gt(s.bdFollowUps.createdAt, sql`now() - interval '${sql.raw(String(RETRY_WINDOW_MINUTES))} minutes'`),
          ),
        )
        .orderBy(desc(s.bdFollowUps.attemptNumber))
        .limit(1)
      if (saved) return saved
    }
    validateFollowUp(input.outcome, input.nextAction, enquiry.status)
    const [count] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(s.bdFollowUps)
      .where(and(eq(s.bdFollowUps.enquiryId, enquiry.id), eq(s.bdFollowUps.outcome, "No Response")))
    if (input.outcome === "No Response" && count.n >= 3) throw new BusinessRuleError("This enquiry already has three no-response attempts.")
    const [attempt] = await tx
      .select({ n: sql<number>`coalesce(max(${s.bdFollowUps.attemptNumber}), 0)::int + 1` })
      .from(s.bdFollowUps)
      .where(eq(s.bdFollowUps.enquiryId, enquiry.id))
    const [followUp] = await tx
      .insert(s.bdFollowUps)
      .values({
        organisationId: getCurrentOrgId()!,
        enquiryId: enquiry.id,
        attemptNumber: attempt.n,
        scheduledDate: input.scheduledDate || null,
        actualDate: input.actualDate,
        outcome: input.outcome,
        notes: clean(input.notes),
        nextAction: clean(input.nextAction, 500),
        performedBy: me.id,
      })
      .returning()
    if (input.taskId) {
      const [task] = await tx
        .select()
        .from(s.bdFollowUpTasks)
        .where(and(eq(s.bdFollowUpTasks.id, input.taskId), eq(s.bdFollowUpTasks.enquiryId, enquiry.id)))
        .for("update")
      if (!task || task.status !== "Pending") throw new BusinessRuleError("This scheduled follow-up is no longer pending.")
      await tx
        .update(s.bdFollowUpTasks)
        .set({ status: "Completed", completedAt: new Date(), completedBy: me.id })
        .where(eq(s.bdFollowUpTasks.id, task.id))
    }
    const afterFollowUp = statusAfterFollowUp(input.outcome, count.n + (input.outcome === "No Response" ? 1 : 0))
    // Quoted / Work Confirmed are set by quotations: a follow-up note must not drag the enquiry
    // back, unless the outcome itself closes it.
    const closingOutcome = afterFollowUp === "Not Interested" || afterFollowUp === "Closed - No Response"
    const status =
      enquiry.status === "Work Confirmed" || (enquiry.status === "Quoted" && !closingOutcome) ? enquiry.status : afterFollowUp
    // A scheduled date is a pending next action even without a description: without the task the timeline showed the
    // date while "Scheduled next actions" (and the follow-up queue) stayed empty. A date on a closing outcome with
    // nothing to do is not queued.
    const closing = status === "Not Interested" || status === "Closed - No Response"
    if (input.scheduledDate && (input.nextAction?.trim() || !closing))
      await tx.insert(s.bdFollowUpTasks).values({
        organisationId: getCurrentOrgId()!,
        enquiryId: enquiry.id,
        scheduledDate: input.scheduledDate,
        nextAction: input.nextAction?.trim().slice(0, 500) || "Follow up",
        createdBy: me.id,
      })
    await tx.update(s.bdEnquiries).set({ status, updatedAt: new Date() }).where(eq(s.bdEnquiries.id, enquiry.id))
    if (status !== enquiry.status) await recordEnquiryStatus(tx, enquiry.id, enquiry.status, status, me.id, input.outcome)
    await audit(tx, me, "followup.record", "bd_enquiry", enquiry.id, {
      from: enquiry.status,
      to: status,
      followUpId: followUp.id,
      outcome: followUp.outcome,
      attemptNumber: followUp.attemptNumber,
    })
    return followUp
  })
}

async function _reopenEnquiry(enquiryId: string, reason: string) {
  const me = await requirePermission("bd:reopen")
  enquiryId = z.uuid().parse(enquiryId)
  reason = z.string().trim().min(1).max(1000).parse(reason)
  if (!reason.trim()) throw new BusinessRuleError("A reason is required to reopen an enquiry.")
  const db = getUserDb()
  return db.transaction(async (tx) => {
    const [enquiry] = await tx.select(enquiryCols).from(s.bdEnquiries).where(eq(s.bdEnquiries.id, enquiryId)).for("update")
    if (enquiry) await assertActive("enquiry", enquiry.id)
    if (!enquiry || !["Closed - No Response", "Not Interested"].includes(enquiry.status))
      throw new BusinessRuleError("Only closed enquiries can be reopened.")
    await tx.update(s.bdEnquiries).set({ status: "Follow-up Required", updatedAt: new Date() }).where(eq(s.bdEnquiries.id, enquiryId))
    await recordEnquiryStatus(tx, enquiryId, enquiry.status, "Follow-up Required", me.id, reason)
    await audit(tx, me, "enquiry.reopen", "bd_enquiry", enquiryId, {
      from: enquiry.status,
      to: "Follow-up Required",
      reason: reason.trim(),
    })
    return true
  })
}

const STAFF_SETTABLE_STATUSES = ["New", "Follow-up Required", "Interested", "Not Interested"] as const

const enquiryUpdateInput = z.object({
  enquiryId: z.uuid(),
  contact: z.string().max(180).optional(),
  phone: phoneField,
  email: z.union([z.literal(""), z.email()]).optional(),
  leadSourceId: settingId,
  serviceTypeId: settingId,
  description: z.string().trim().min(1).max(4000).optional(),
  assigneeId: z.string().max(64).optional(),
  priority: z.enum(["low", "normal", "high"]).optional(),
  notes: z.string().max(4000).optional(),
  status: z.enum(ENQUIRY_STATUSES).optional(),
  reason: z.string().max(500).optional(),
})

async function _updateEnquiry(input: z.input<typeof enquiryUpdateInput>) {
  const me = await requirePermission("bd:assigned:write")
  const p = enquiryUpdateInput.parse(input)
  const staff = can(me.role, "bd:manage")
  const db = getUserDb()
  return db.transaction(async (tx) => {
    const [enquiry] = await tx.select(enquiryCols).from(s.bdEnquiries).where(eq(s.bdEnquiries.id, p.enquiryId)).for("update")
    if (!enquiry) throw new BusinessRuleError("Enquiry not found.")
    await assertActive("enquiry", enquiry.id)
    if (!staff && enquiry.assigneeId !== me.id) throw new PermissionError()
    // Employees may update notes and priority on their own enquiries; everything else is a manager/admin change.
    const next: Record<string, unknown> = staff
      ? {
          contact: opt(p.contact, (v) => clean(v, 180)),
          phone: opt(p.phone, (v) => clean(v, 80)),
          email: opt(p.email, (v) => clean(v, 180)?.toLowerCase() ?? null),
          leadSourceId: opt(p.leadSourceId, (v) => (v ? Number(v) : null)),
          serviceTypeId: opt(p.serviceTypeId, (v) => (v ? Number(v) : null)),
          description: opt(p.description, (v) => clean(v)),
          assigneeId: opt(p.assigneeId, (v) => clean(v, 64)),
          priority: p.priority,
          notes: opt(p.notes, (v) => clean(v)),
        }
      : { priority: p.priority, notes: opt(p.notes, (v) => clean(v)) }
    if (p.status && p.status !== enquiry.status) {
      if (!staff) throw new PermissionError()
      if (!(STAFF_SETTABLE_STATUSES as readonly string[]).includes(p.status))
        throw new BusinessRuleError("Quoted and Work Confirmed are set by quotations; closed enquiries are reopened with a reason.")
      if (["Quoted", "Work Confirmed", "Closed - No Response"].includes(enquiry.status))
        throw new BusinessRuleError("This enquiry's status is controlled by its quotation/follow-up workflow.")
      if (!p.reason?.trim()) throw new BusinessRuleError("A reason is required to change an enquiry status manually.")
      next.status = p.status
    }
    if (staff && typeof next.assigneeId === "string" && next.assigneeId !== enquiry.assigneeId) {
      const [assignee] = await tx
        .select({ id: s.user.id, banned: s.user.banned })
        .from(s.user)
        .where(and(eq(s.user.id, next.assigneeId), eq(s.user.role, "employee")))
      if (!assignee || assignee.banned) throw new BusinessRuleError("Choose an Employee account for assignment.")
    }
    const changes = diff(enquiry as unknown as Record<string, unknown>, next)
    if (!Object.keys(changes).length) return { changed: false }
    const set = Object.fromEntries(Object.keys(changes).map((k) => [k, next[k]]))
    if (p.reason?.trim()) changes.reason = { from: null, to: p.reason.trim().slice(0, 500) }
    await tx
      .update(s.bdEnquiries)
      .set({ ...set, updatedAt: new Date() })
      .where(eq(s.bdEnquiries.id, enquiry.id))
    await tx.insert(s.bdEnquiryHistory).values({ organisationId: getCurrentOrgId()!, enquiryId: enquiry.id, changes, actorId: me.id })
    await audit(tx, me, "enquiry.update", "bd_enquiry", enquiry.id, { changes })
    return { changed: true }
  })
}

async function _enquiryHistory(enquiryId: string, cursor?: string | null) {
  await requirePermission("bd:view")
  const { dir, cursor: cur } = parseDirCursor(cursor)
  const t = s.bdEnquiryHistory,
    size = HISTORY_PAGE_SIZE,
    back = queryDescending(true, dir)
  const rows = await getUserDb()
    .select({ h: t, actor: s.user.name, ck: sql<string>`${t.changedAt}::text`, total: sql<number>`(select count(*)::int from bd_enquiry_history where enquiry_id = ${enquiryId})` })
    .from(t)
    .leftJoin(s.user, eq(s.user.id, t.actorId))
    .where(and(eq(t.enquiryId, z.uuid().parse(enquiryId)), keysetPredicate(t.changedAt, t.id, cur, dir, true, "timestamptz")))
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

async function _enquiryPage(opts: { search?: string; status?: string; assigneeId?: string; page?: number; cursor?: string | null } = {}) {
  const me = await requirePermission("bd:view")
  const { dir, cursor: cur } = parseDirCursor(opts.cursor)
  const db = getUserDb(),
    q = opts.search?.trim() ?? ""
  const where = and(
    notArchived(s.bdEnquiries.archivedAt),
    notArchived(s.bdCompanies.archivedAt),
    q
      ? or(
          sql`${s.bdCompanies.name} ilike ${like(q)}`,
          sql`${s.bdEnquiries.description} ilike ${like(q)}`,
          sql`${s.bdEnquiries.status} ilike ${like(q)}`,
          sql`${s.bdEnquiries.contact} ilike ${like(q)}`,
        )
      : undefined,
    opts.status ? eq(s.bdEnquiries.status, opts.status) : undefined,
    opts.assigneeId === "none"
      ? sql`${s.bdEnquiries.assigneeId} is null`
      : opts.assigneeId
        ? eq(s.bdEnquiries.assigneeId, opts.assigneeId)
        : undefined,
    me.role === "employee" ? eq(s.bdEnquiries.assigneeId, me.id) : undefined,
  )
  const size = PAGE_SIZE
  const keyset = keysetPredicate(s.bdEnquiries.enquiryDate, s.bdEnquiries.id, cur, dir, true, "date")
  // Total as a window count in the same statement (was count-then-rows: 2 round trips on pool max 1;
  // joins are many-to-one so count(*) over () is the filtered enquiry count, before LIMIT).
  const rows = await db
    .select({
      total: sql<number>`count(*) over ()::int`,
      enquiry: enquiryCols,
      company: companyCols,
      service: s.bdServiceTypes,
      source: s.bdLeadSources,
      assignee: s.user.name,
    })
    .from(s.bdEnquiries)
    .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdEnquiries.companyId))
    .leftJoin(s.bdServiceTypes, eq(s.bdServiceTypes.id, s.bdEnquiries.serviceTypeId))
    .leftJoin(s.bdLeadSources, eq(s.bdLeadSources.id, s.bdEnquiries.leadSourceId))
    .leftJoin(s.user, eq(s.user.id, s.bdEnquiries.assigneeId))
    .where(and(where, keyset))
    .orderBy(
      queryDescending(true, dir) ? desc(s.bdEnquiries.enquiryDate) : asc(s.bdEnquiries.enquiryDate),
      queryDescending(true, dir) ? desc(s.bdEnquiries.id) : asc(s.bdEnquiries.id),
    )
    .limit(size + 1)
  const total =
    rows[0]?.total ??
    (cur
      ? (
          await db
            .select({ total: sql<number>`count(*)::int` })
            .from(s.bdEnquiries)
            .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdEnquiries.companyId))
            .where(where)
        )[0].total
      : 0)
  return {
    ...finishKeysetPage(
      rows.map((r) => withoutKey(r, "total")),
      size,
      dir,
      !!cur,
      (r) => r.enquiry.enquiryDate,
      (r) => r.enquiry.id,
    ),
    total: Number(total),
    page: 1,
  }
}

/** Pending follow-up tasks: due today, overdue (before today) or upcoming (next 7 days). Keyset-paged on (scheduled date, id). */
async function _followUpQueue(kind: "due" | "overdue" | "upcoming", cursor?: string | null) {
  const me = await requirePermission("bd:view")
  const todayDate = isoToday()
  const range =
    kind === "due"
      ? eq(s.bdFollowUpTasks.scheduledDate, todayDate)
      : kind === "overdue"
        ? lt(s.bdFollowUpTasks.scheduledDate, todayDate)
        : and(gt(s.bdFollowUpTasks.scheduledDate, todayDate), lte(s.bdFollowUpTasks.scheduledDate, addDays(todayDate, 7)))
  return pendingFollowUps(me, range, cursor)
}

/** Pending tasks of enquiries that are not archived; an employee has only those assigned to them. */
const pendingWhere = (me: { id: string; role: string }) =>
  and(
    notArchived(s.bdEnquiries.archivedAt),
    notArchived(s.bdCompanies.archivedAt),
    eq(s.bdFollowUpTasks.status, "Pending"),
    me.role === "employee" ? eq(s.bdEnquiries.assigneeId, me.id) : undefined,
  )

/** How many of the pending tasks this user can see are due on or before `day` (overdue and due today): the sidebar badge's BD part. */
async function _pendingFollowUpCount(day: string) {
  const me = await requirePermission("bd:view")
  const [row] = await getUserDb()
    .select({ n: sql<number>`count(*)::int` })
    .from(s.bdFollowUpTasks)
    .innerJoin(s.bdEnquiries, eq(s.bdEnquiries.id, s.bdFollowUpTasks.enquiryId))
    .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdEnquiries.companyId))
    .where(and(pendingWhere(me), lte(s.bdFollowUpTasks.scheduledDate, day)))
  return row?.n ?? 0
}

async function pendingFollowUps(me: { id: string; role: string }, range: SQL | undefined, cursor?: string | null) {
  const { dir, cursor: cur } = parseDirCursor(cursor)
  const db = getUserDb()
  const where = and(pendingWhere(me), range)
  const size = PAGE_SIZE
  const keyset = keysetPredicate(s.bdFollowUpTasks.scheduledDate, s.bdFollowUpTasks.id, cur, dir, false, "date")
  const back = queryDescending(false, dir)
  const rows = await db
    .select({ task: s.bdFollowUpTasks, enquiry: enquiryCols, company: companyCols, assignee: s.user.name })
    .from(s.bdFollowUpTasks)
    .innerJoin(s.bdEnquiries, eq(s.bdEnquiries.id, s.bdFollowUpTasks.enquiryId))
    .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdEnquiries.companyId))
    .leftJoin(s.user, eq(s.user.id, s.bdEnquiries.assigneeId))
    .where(and(where, keyset))
    .orderBy(
      back ? desc(s.bdFollowUpTasks.scheduledDate) : asc(s.bdFollowUpTasks.scheduledDate),
      back ? desc(s.bdFollowUpTasks.id) : asc(s.bdFollowUpTasks.id),
    )
    .limit(size + 1)
  return finishKeysetPage(
    rows,
    size,
    dir,
    !!cur,
    (r) => r.task.scheduledDate,
    (r) => r.task.id,
  )
}

/**
 * Business Development on the Follow-ups page: how many pending tasks are overdue, due today and due up to `days` days from today
 * (today included), the oldest overdue date, and one page of each requested list. Same day boundaries as the lead lists there.
 */
async function _followUpsOverview(opts: {
  today: string
  days: number
  /** Only the enquiries assigned to this user. */
  mine?: boolean
  overdue?: { cursor?: string }
  due?: { cursor?: string; todayOnly?: boolean }
}) {
  const me = await requirePermission("bd:view")
  const date = s.bdFollowUpTasks.scheduledDate
  const until = addDays(opts.today, opts.days)
  const own = opts.mine ? eq(s.bdEnquiries.assigneeId, me.id) : undefined
  const [counts] = await getUserDb()
    .select({
      overdue: sql<number>`count(*) filter (where ${date} < ${opts.today})::int`,
      today: sql<number>`count(*) filter (where ${date} = ${opts.today})::int`,
      week: sql<number>`count(*) filter (where ${date} >= ${opts.today})::int`,
      oldest: sql<string | null>`(min(${date}) filter (where ${date} < ${opts.today}))::text`,
    })
    .from(s.bdFollowUpTasks)
    .innerJoin(s.bdEnquiries, eq(s.bdEnquiries.id, s.bdFollowUpTasks.enquiryId))
    .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdEnquiries.companyId))
    .where(and(pendingWhere(me), own, lte(date, until)))
  return {
    ...counts,
    overdueList: opts.overdue && counts.overdue ? await pendingFollowUps(me, and(own, lt(date, opts.today)), opts.overdue.cursor) : null,
    dueList:
      opts.due && (opts.due.todayOnly ? counts.today : counts.week)
        ? await pendingFollowUps(
            me,
            and(own, opts.due.todayOnly ? eq(date, opts.today) : and(gte(date, opts.today), lte(date, until))),
            opts.due.cursor,
          )
        : null,
  }
}

async function _listEnquiriesCursor(search = "", cursorRaw?: string | null, pageSize = 50) {
  const me = await requirePermission("bd:view")
  const db = getUserDb()
  const q = search.trim()
  const pattern = q ? likePat(q) : null
  const cur = decodeCursor(cursorRaw ?? null)
  // orderBy desc enquiryDate, desc id; keyset: (enquiryDate,id) < (k,id)
  const keyset = cur
    ? or(lt(s.bdEnquiries.enquiryDate, cur.k), and(eq(s.bdEnquiries.enquiryDate, cur.k), lt(s.bdEnquiries.id, cur.id)))
    : undefined
  const size = clampPageSize(pageSize, 50, 100)
  const rows = await db
    .select({ enquiry: enquiryCols, company: companyCols, service: s.bdServiceTypes, source: s.bdLeadSources, assignee: s.user.name })
    .from(s.bdEnquiries)
    .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdEnquiries.companyId))
    .leftJoin(s.bdServiceTypes, eq(s.bdServiceTypes.id, s.bdEnquiries.serviceTypeId))
    .leftJoin(s.bdLeadSources, eq(s.bdLeadSources.id, s.bdEnquiries.leadSourceId))
    .leftJoin(s.user, eq(s.user.id, s.bdEnquiries.assigneeId))
    .where(
      and(
        notArchived(s.bdEnquiries.archivedAt),
        notArchived(s.bdCompanies.archivedAt),
        me.role === "employee" ? eq(s.bdEnquiries.assigneeId, me.id) : undefined,
        pattern
          ? or(ilike(s.bdCompanies.name, pattern), ilike(s.bdEnquiries.description, pattern), ilike(s.bdEnquiries.status, pattern))
          : undefined,
        keyset,
      ),
    )
    .orderBy(desc(s.bdEnquiries.enquiryDate), desc(s.bdEnquiries.id))
    .limit(size + 1)
  return splitCursorPage(
    rows,
    size,
    (r) => r.enquiry.enquiryDate,
    (r) => r.enquiry.id,
  )
}

/**
 * Everything the enquiries list page renders, in ONE bd() context. The page used to call enquiryPage +
 * assignableEmployees + followUpQueue as three top-level BD operations: three organisation resolves,
 * three transactions, three module checks and three archive probes, serialised on the single pooled
 * socket. Nested calls here reuse the one context.
 */
async function _enquiriesPageData(opts: {
  search?: string
  status?: string
  assigneeId?: string
  cursor?: string
  queue?: "due" | "overdue" | "upcoming"
  queueCursor?: string
}) {
  const [result, employees, tasks] = await inTurn(
    // A queue is its own list: the enquiries behind it are not shown then.
    () => (opts.queue ? Promise.resolve(null) : enquiryPage({ search: opts.search, status: opts.status, assigneeId: opts.assigneeId, cursor: opts.cursor })),
    () => assignableEmployees(),
    () => opts.queue ? followUpQueue(opts.queue, opts.queueCursor) : Promise.resolve(null),
  )
  return { result, employees, tasks }
}

/** Enquiry detail page data in one bd() context (detail + assignees + history), for the same reason. */
async function _enquiryDetailPageData(enquiryId: string, historyCursor?: string) {
  const detail = await enquiryDetail(enquiryId)
  if (!detail) return null
  const [employees, history] = await inTurn(() => assignableEmployees(), () => enquiryHistory(enquiryId, historyCursor))
  return { detail, employees, history }
}

export const enquiriesPageData = bdRead("enquiriesPageData", _enquiriesPageData)
export const enquiryDetailPageData = bdRead("enquiryDetailPageData", _enquiryDetailPageData)
export const listEnquiriesCursor = bdRead("listEnquiriesCursor", _listEnquiriesCursor)
export const listEnquiries = bdRead("listEnquiries", _listEnquiries)
export const enquiryDetail = bdRead("enquiryDetail", _enquiryDetail)
export const createEnquiry = bd(_createEnquiry)
export const addFollowUp = bd(_addFollowUp)
export const reopenEnquiry = bd(_reopenEnquiry)
export const updateEnquiry = bd(_updateEnquiry)
export const enquiryHistory = bdRead("enquiryHistory", _enquiryHistory)
export const enquiryPage = bdRead("enquiryPage", _enquiryPage)
export const followUpQueue = bdRead("followUpQueue", _followUpQueue)
export const followUpsOverview = bdRead("followUpsOverview", _followUpsOverview)
export const pendingFollowUpCount = bd(_pendingFollowUpCount)
