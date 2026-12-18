import "server-only"
import { and, asc, count, desc, eq, gte, gt, ilike, inArray, isNull, lt, lte, ne, notLike, or, sql, type SQL } from "drizzle-orm"
import { PREVIEW_EMAIL_LIKE } from "@/lib/demo-roles"
import type { Tx } from "@/db"
import { getCurrentOrgId, getUserDb } from "@/db/rls"
import { withActiveOrganisationContext } from "@/lib/organisation-context"
import { z } from "zod"
import * as s from "@/db/schema"
import { today } from "@/lib/dates"
import { AsyncLocalStorage } from "node:async_hooks"
import { can, type Permission } from "@/lib/permissions"
import { ModuleDisabledError, PermissionError, SessionEndedError, getCurrentUser, getRequestUser, requirePermission as requireSessionPermission, type CurrentUser } from "@/lib/session"
import { isModuleEnabledFor } from "@/lib/modules/access"
import { requestMemo } from "@/lib/request-memo"
import { getSettings } from "@/lib/settings"
import { buildInvoiceDocument } from "./invoice-document"
import { builtInInvoiceLogo } from "./brand-logo"
import { clampPageSize, decodeCursor, finishKeysetPage, keysetPredicate, parseDirCursor, queryDescending, splitCursorPage, stableKey } from "@/lib/pagination"
import { BusinessRuleError, computeQuoteTotals, ENQUIRY_STATUSES, normaliseContact, outstandingAsOf, parseMinorAmount, parseNonNegativeMinorAmount, parseQuantity, parseTaxRate, statusAfterFollowUp, validateAllocation, validateFollowUp, validateInvoiceTotal, type FollowUpOutcome } from "./rules"

const isoToday = () => today("Asia/Kolkata")
const currencyCode = (v: string) => {
  const value = v.trim().toUpperCase()
  if (!/^[A-Z]{3}$/.test(value)) throw new BusinessRuleError("Choose a valid ISO currency code.")
  return value
}
const clean = (v: unknown, max = 4000) => typeof v === "string" ? v.trim().slice(0, max) || null : null
const isoDate=z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const phoneField=z.union([z.literal(""),z.string().trim().regex(/^[0-9+()\-\s.]{6,40}$/,"Enter a valid phone number (digits, spaces, +, ( ) and - only).")]).optional()
const companyInput=z.object({name:z.string().trim().min(1,"Company name is required.").max(180),industry:z.string().max(120).optional(),contact:z.string().max(180).optional(),phone:phoneField,email:z.union([z.literal(""),z.email()]).optional(),address:z.string().max(600).optional(),notes:z.string().max(4000).optional()})
const settingId=z.string().regex(/^\d*$/).optional()
const enquiryInput=z.object({companyId:z.uuid(),enquiryDate:isoDate,contact:z.string().max(180).optional(),phone:phoneField,email:z.union([z.literal(""),z.email()]).optional(),leadSourceId:settingId,serviceTypeId:settingId,description:z.string().trim().min(1).max(4000),assigneeId:z.string().max(64).optional(),priority:z.enum(["low","normal","high"]).optional(),notes:z.string().max(4000).optional()})
const followUpInput=z.object({enquiryId:z.uuid(),scheduledDate:z.union([z.literal(""),isoDate]).optional(),actualDate:isoDate,outcome:z.enum(["No Response","Connected","Callback Requested","Interested","Not Interested","Other"]),notes:z.string().max(4000).optional(),nextAction:z.string().max(500).optional(),taskId:z.union([z.literal(""),z.uuid()]).optional()})
const quoteItemInput=z.object({description:z.string().max(500),quantity:z.string().max(20),unitPrice:z.string().max(32),discount:z.string().max(32).optional(),taxRate:z.string().max(10).optional()})
const quoteInput=z.object({enquiryId:z.uuid(),quoteDate:isoDate,validUntil:z.union([z.literal(""),isoDate]).optional(),serviceTypeId:settingId,description:z.string().max(4000).optional(),amount:z.string().max(32).optional(),items:z.array(quoteItemInput).max(50).optional(),currency:z.string().regex(/^[A-Za-z]{3}$/)})
const decisionInput=z.object({quotationId:z.uuid(),status:z.enum(["Sent","Accepted","Rejected","Expired"]),reason:z.string().max(500).optional()})
const workInput=z.object({workOrderId:z.uuid(),status:z.enum(["Not Started","In Progress","On Hold","Completed","Cancelled"]),actualEndDate:z.union([z.literal(""),isoDate]).optional()})
const invoiceInput=z.object({workOrderId:z.uuid(),invoiceNumber:z.string().trim().min(1).max(80),invoiceDate:isoDate,dueDate:z.union([z.literal(""),isoDate]).optional(),amount:z.string().max(32).optional()})
const invoiceEditInput=z.object({invoiceId:z.uuid(),invoiceNumber:z.string().trim().min(1).max(80),invoiceDate:isoDate,dueDate:z.union([z.literal(""),isoDate]).optional(),amount:z.string().min(1).max(32)})
const paymentInput=z.object({companyId:z.uuid(),paymentDate:isoDate,amount:z.string().min(1).max(32),currency:z.string().regex(/^[A-Za-z]{3}$/),method:z.string().max(80).optional(),reference:z.string().max(120).optional(),notes:z.string().max(4000).optional(),idempotencyKey:z.string().trim().min(1).max(100),allocations:z.array(z.object({invoiceId:z.uuid(),amount:z.string().min(1).max(32)})).max(20)})
const audit = (tx: Tx, actor: { id: string; email: string }, action: string, entity: string, entityId: string, details: Record<string, unknown>) =>
  tx.insert(s.auditLogs).values({ organisationId: getCurrentOrgId()!, userId: actor.id, userEmail: actor.email, action: `bd.${action}`, entity, entityId, details })

/**
 * Runs a Business Development operation inside a transaction carrying the verified user's RLS context (fail closed).
 * The user verified here is reused for the permission checks inside the operation, so no second session lookup runs
 * while the transaction holds its connection (that would deadlock single-connection PGlite and waste a pooled one).
 */
const verifiedUser = new AsyncLocalStorage<CurrentUser>()
function bd<A extends unknown[], R>(fn: (...args: A) => Promise<R>) {
  return async (...args: A): Promise<R> => {
    const nested = verifiedUser.getStore() !== undefined
    const user = verifiedUser.getStore() ?? getRequestUser() ?? (await getCurrentUser())
    if (!user) throw new SessionEndedError() // API routes answer 401 (not 403) when the session is gone
    return verifiedUser.run(user, () => withActiveOrganisationContext(user.id, user.activeOrganisationId, async () => {
      // Organisation module switch. Inside this wrapper requirePermission below only checks the role, so the switch is enforced once here, at entry.
      if (!nested && !(await isModuleEnabledFor(user, "business-development"))) throw new ModuleDisabledError("business-development")
      return fn(...args)
    }))
  }
}

/**
 * `bd()` for read-only operations used while rendering pages. A page is rendered in more than one pass per request; this loads the
 * data once per read-only request through request-memo.ts (keyed by the proxy's request id plus the cookie, never shared across
 * requests or users, and off for server actions and non-GET requests). Calls nested inside another operation, and arguments that
 * cannot be serialised, simply run as before. Only list functions here that change nothing.
 */
function bdRead<A extends unknown[], R>(name: string, fn: (...args: A) => Promise<R>) {
  const run = bd(fn)
  return async (...args: A): Promise<R> => {
    if (verifiedUser.getStore() !== undefined) return run(...args)
    let key: string
    try {
      key = JSON.stringify(args) ?? ""
    } catch {
      return run(...args)
    }
    return requestMemo(`bd:${name}`, [key], () => run(...args))
  }
}

async function requirePermission(permission: Permission): Promise<CurrentUser> {
  const user = verifiedUser.getStore()
  if (!user) return requireSessionPermission(permission)
  if (!can(user.role, permission)) throw new PermissionError()
  return user
}

async function manage() { return requirePermission("bd:manage") }
async function finance() { return requirePermission("bd:finance") }

async function _listCompanies(search = "") {
  const me = await requirePermission("bd:view")
  const db = getUserDb()
  const needle = `%${search.trim().replace(/[\%_]/g, "\\$&")}%`
  const filter = search.trim() ? or(sql`${s.bdCompanies.name} ilike ${needle}`, sql`${s.bdCompanies.phone} ilike ${needle}`, sql`${s.bdCompanies.email} ilike ${needle}`) : undefined
  const scope = me.role === "employee" ? sql`exists (select 1 from bd_enquiries e where e.company_id = ${s.bdCompanies.id} and e.assignee_id = ${me.id})` : undefined
  return db.select().from(s.bdCompanies).where(and(filter, scope)).orderBy(asc(s.bdCompanies.name)).limit(100)
}

async function _listEnquiries(search = "") {
  const me = await requirePermission("bd:view")
  const db = getUserDb()
  const needle = search.trim()
  // Filter in SQL, before the limit: searching in JavaScript after LIMIT 300 silently dropped valid matches
  // that were older than the newest 300 enquiries (same for the employee scope).
  const pattern = needle ? `%${needle.replace(/[\\%_]/g, "\\$&")}%` : null
  return db.select({ enquiry: s.bdEnquiries, company: s.bdCompanies, service: s.bdServiceTypes, source: s.bdLeadSources, assignee: s.user.name })
    .from(s.bdEnquiries).innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdEnquiries.companyId))
    .leftJoin(s.bdServiceTypes, eq(s.bdServiceTypes.id, s.bdEnquiries.serviceTypeId))
    .leftJoin(s.bdLeadSources, eq(s.bdLeadSources.id, s.bdEnquiries.leadSourceId))
    .leftJoin(s.user, eq(s.user.id, s.bdEnquiries.assigneeId))
    .where(and(
      me.role === "employee" ? eq(s.bdEnquiries.assigneeId, me.id) : undefined,
      pattern ? or(ilike(s.bdCompanies.name, pattern), ilike(s.bdEnquiries.description, pattern), ilike(s.bdEnquiries.status, pattern)) : undefined,
    ))
    .orderBy(desc(s.bdEnquiries.enquiryDate)).limit(300)
}

async function _companyDetail(companyId: string) {
  const me = await requirePermission("bd:view")
  if (!z.uuid().safeParse(companyId).success) return null
  const db = getUserDb()
  const [company] = await db.select().from(s.bdCompanies).where(eq(s.bdCompanies.id, companyId))
  if (!company) return null
  let enquiries = await db.select().from(s.bdEnquiries).where(eq(s.bdEnquiries.companyId, companyId)).orderBy(desc(s.bdEnquiries.enquiryDate))
  if (me.role === "employee") enquiries = enquiries.filter((x) => x.assigneeId === me.id)
  if (me.role === "employee" && !enquiries.length) throw new PermissionError()
  return { company, enquiries }
}

async function _enquiryDetail(enquiryId: string) {
  const me = await requirePermission("bd:view")
  if (!z.uuid().safeParse(enquiryId).success) return null
  const db = getUserDb()
  const [enquiry] = await db.select().from(s.bdEnquiries).where(eq(s.bdEnquiries.id, enquiryId))
  if (!enquiry) return null
  if (me.role === "employee" && enquiry.assigneeId !== me.id) throw new PermissionError()
  const [[company], followUps, tasks, quotes, services, sources, work] = await Promise.all([
    db.select().from(s.bdCompanies).where(eq(s.bdCompanies.id, enquiry.companyId)),
    db.select().from(s.bdFollowUps).where(eq(s.bdFollowUps.enquiryId, enquiryId)).orderBy(asc(s.bdFollowUps.attemptNumber)),
    db.select().from(s.bdFollowUpTasks).where(eq(s.bdFollowUpTasks.enquiryId, enquiryId)).orderBy(asc(s.bdFollowUpTasks.scheduledDate)),
    db.select().from(s.bdQuotations).where(eq(s.bdQuotations.enquiryId, enquiryId)).orderBy(desc(s.bdQuotations.quoteDate)),
    db.select().from(s.bdServiceTypes).where(eq(s.bdServiceTypes.active, true)).orderBy(asc(s.bdServiceTypes.sortOrder)),
    db.select().from(s.bdLeadSources).where(eq(s.bdLeadSources.active, true)).orderBy(asc(s.bdLeadSources.sortOrder)),
    db.select().from(s.bdWorkOrders).where(eq(s.bdWorkOrders.enquiryId, enquiryId)),
  ])
  return { enquiry, company, followUps, tasks, quotes, services, sources, work }
}

async function _bdLookups() {
  await requirePermission("bd:view")
  const db = getUserDb()
  const [services, sources] = await Promise.all([
    db.select().from(s.bdServiceTypes).where(eq(s.bdServiceTypes.active, true)).orderBy(asc(s.bdServiceTypes.sortOrder)),
    db.select().from(s.bdLeadSources).where(eq(s.bdLeadSources.active, true)).orderBy(asc(s.bdLeadSources.sortOrder)),
  ])
  return { services, sources }
}

async function _settingsRows() {
  await requirePermission("bd:settings")
  const db = getUserDb()
  const [services, sources] = await Promise.all([
    db.select().from(s.bdServiceTypes).orderBy(asc(s.bdServiceTypes.sortOrder)),
    db.select().from(s.bdLeadSources).orderBy(asc(s.bdLeadSources.sortOrder)),
  ])
  return { services, sources }
}

async function _createCompany(input: { name: string; industry?: string; contact?: string; phone?: string; email?: string; address?: string; notes?: string }) {
  const me = await manage()
  input=companyInput.parse(input)
  const name = input.name.trim().slice(0, 180)
  if (!name) throw new BusinessRuleError("Company name is required.")
  const phone = clean(input.phone, 80)
  const email = clean(input.email, 180)?.toLowerCase() ?? null
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new BusinessRuleError("Enter a valid email address.")
  const db = getUserDb()
  const normalizedPhone = normaliseContact(phone)
  const [duplicates] = await db.select({ id: s.bdCompanies.id }).from(s.bdCompanies).where(or(
    normalizedPhone ? sql`regexp_replace(lower(coalesce(${s.bdCompanies.phone}, '')), '[\\s()-]+', '', 'g') = ${normalizedPhone}` : undefined,
    email ? sql`lower(coalesce(${s.bdCompanies.email}, '')) = ${email}` : undefined,
  )).limit(1)
  return db.transaction(async (tx) => {
    const [company] = await tx.insert(s.bdCompanies).values({ organisationId: getCurrentOrgId()!, name, industry: clean(input.industry, 120), contact: clean(input.contact, 180), phone, email, address: clean(input.address, 600), notes: clean(input.notes), createdBy: me.id }).returning()
    await audit(tx, me, "company.create", "bd_company", company.id, { name, possibleDuplicateOf: duplicates?.id ?? null })
    return { company, possibleDuplicate: duplicates?.id ?? null }
  })
}

async function _createEnquiry(input: { companyId: string; enquiryDate: string; contact?: string; phone?: string; email?: string; leadSourceId?: string; serviceTypeId?: string; description?: string; assigneeId?: string; priority?: string; notes?: string }) {
  const me = await manage()
  input=enquiryInput.parse(input)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.enquiryDate)) throw new BusinessRuleError("Choose a valid enquiry date.")
  if (!input.description?.trim()) throw new BusinessRuleError("Enquiry description is required.")
  const db = getUserDb()
  return db.transaction(async (tx) => {
    const [company] = await tx.select().from(s.bdCompanies).where(eq(s.bdCompanies.id, input.companyId)).for("update")
    if (!company) throw new BusinessRuleError("Company not found.")
    if (input.assigneeId) {
      const [assignee] = await tx.select({ id: s.user.id, banned: s.user.banned }).from(s.user).where(and(eq(s.user.id, input.assigneeId), eq(s.user.role, "employee")))
      if (!assignee || assignee.banned) throw new BusinessRuleError("Choose an Employee account for assignment.")
    }
    const [row] = await tx.insert(s.bdEnquiries).values({ organisationId: getCurrentOrgId()!,
      companyId: company.id, enquiryDate: input.enquiryDate, contact: clean(input.contact, 180), phone: clean(input.phone, 80), email: clean(input.email, 180)?.toLowerCase() ?? null,
      leadSourceId: input.leadSourceId ? Number(input.leadSourceId) : null, serviceTypeId: input.serviceTypeId ? Number(input.serviceTypeId) : null,
      description: clean(input.description), assigneeId: clean(input.assigneeId, 64), priority: ["low", "normal", "high"].includes(input.priority ?? "") ? input.priority! : "normal", status: "New", notes: clean(input.notes), createdBy: me.id,
    }).returning()
    await audit(tx, me, "enquiry.create", "bd_enquiry", row.id, { companyId: company.id, status: "New" })
    return row
  })
}

async function _addFollowUp(input: { enquiryId: string; scheduledDate?: string; actualDate: string; outcome: FollowUpOutcome; notes?: string; nextAction?: string; taskId?: string }) {
  const me = await requirePermission("bd:assigned:write")
  input=followUpInput.parse(input)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.actualDate)) throw new BusinessRuleError("Choose a valid actual follow-up date.")
  if (input.actualDate > isoToday()) throw new BusinessRuleError("A follow-up cannot be recorded with a future date. Schedule it as a next action instead.")
  const db = getUserDb()
  return db.transaction(async (tx) => {
    const [enquiry] = await tx.select().from(s.bdEnquiries).where(eq(s.bdEnquiries.id, input.enquiryId)).for("update")
    if (!enquiry) throw new BusinessRuleError("Enquiry not found.")
    if (me.role === "employee" && enquiry.assigneeId !== me.id) throw new PermissionError()
    validateFollowUp(input.outcome, input.nextAction, enquiry.status)
    const [count] = await tx.select({ n: sql<number>`count(*)::int` }).from(s.bdFollowUps).where(and(eq(s.bdFollowUps.enquiryId, enquiry.id), eq(s.bdFollowUps.outcome, "No Response")))
    if (input.outcome === "No Response" && count.n >= 3) throw new BusinessRuleError("This enquiry already has three no-response attempts.")
    const [attempt] = await tx.select({ n: sql<number>`coalesce(max(${s.bdFollowUps.attemptNumber}), 0)::int + 1` }).from(s.bdFollowUps).where(eq(s.bdFollowUps.enquiryId, enquiry.id))
    const [followUp] = await tx.insert(s.bdFollowUps).values({ organisationId: getCurrentOrgId()!, enquiryId: enquiry.id, attemptNumber: attempt.n, scheduledDate: input.scheduledDate || null, actualDate: input.actualDate, outcome: input.outcome, notes: clean(input.notes), nextAction: clean(input.nextAction, 500), performedBy: me.id }).returning()
    if (input.taskId) {
      const [task] = await tx.select().from(s.bdFollowUpTasks).where(and(eq(s.bdFollowUpTasks.id, input.taskId), eq(s.bdFollowUpTasks.enquiryId, enquiry.id))).for("update")
      if (!task || task.status !== "Pending") throw new BusinessRuleError("This scheduled follow-up is no longer pending.")
      await tx.update(s.bdFollowUpTasks).set({ status: "Completed", completedAt: new Date(), completedBy: me.id }).where(eq(s.bdFollowUpTasks.id, task.id))
    }
    if (input.scheduledDate && input.nextAction?.trim())
      await tx.insert(s.bdFollowUpTasks).values({ organisationId: getCurrentOrgId()!, enquiryId: enquiry.id, scheduledDate: input.scheduledDate, nextAction: input.nextAction.trim().slice(0, 500), createdBy: me.id })
    const status = statusAfterFollowUp(input.outcome, count.n + (input.outcome === "No Response" ? 1 : 0))
    await tx.update(s.bdEnquiries).set({ status, updatedAt: new Date() }).where(eq(s.bdEnquiries.id, enquiry.id))
    await audit(tx, me, "followup.record", "bd_enquiry", enquiry.id, { from: enquiry.status, to: status, followUpId: followUp.id, outcome: followUp.outcome, attemptNumber: followUp.attemptNumber })
    return followUp
  })
}

async function _reopenEnquiry(enquiryId: string, reason: string) {
  const me = await requirePermission("bd:reopen")
  enquiryId=z.uuid().parse(enquiryId); reason=z.string().trim().min(1).max(1000).parse(reason)
  if (!reason.trim()) throw new BusinessRuleError("A reason is required to reopen an enquiry.")
  const db = getUserDb()
  return db.transaction(async (tx) => {
    const [enquiry] = await tx.select().from(s.bdEnquiries).where(eq(s.bdEnquiries.id, enquiryId)).for("update")
    if (!enquiry || !["Closed - No Response", "Not Interested"].includes(enquiry.status)) throw new BusinessRuleError("Only closed enquiries can be reopened.")
    await tx.update(s.bdEnquiries).set({ status: "Follow-up Required", updatedAt: new Date() }).where(eq(s.bdEnquiries.id, enquiryId))
    await audit(tx, me, "enquiry.reopen", "bd_enquiry", enquiryId, { from: enquiry.status, to: "Follow-up Required", reason: reason.trim() })
    return true
  })
}

async function _createQuotation(input: { enquiryId: string; quoteDate: string; validUntil?: string; serviceTypeId?: string; description?: string; amount?: string; items?: { description: string; quantity: string; unitPrice: string; discount?: string; taxRate?: string }[]; currency: string }) {
  const me = await manage()
  input=quoteInput.parse(input)
  if (input.validUntil && input.validUntil < input.quoteDate) throw new BusinessRuleError("Valid-until date cannot be before the quotation date.")
  // Itemised quotation. A bare amount (older callers) becomes a single item of quantity 1, so every new quotation has items.
  const rawItems = (input.items ?? []).filter((x) => x.description.trim() || x.unitPrice.trim() || x.discount?.trim())
  const itemInputs = rawItems.length
    ? rawItems.map((x) => ({ description: x.description, quantityMilli: parseQuantity(x.quantity || "1"), unitPriceMinor: parseNonNegativeMinorAmount(x.unitPrice), discountMinor: parseNonNegativeMinorAmount(x.discount ?? ""), taxRateBp: parseTaxRate(x.taxRate ?? "") }))
    : input.amount ? [{ description: clean(input.description, 500) ?? "Services as described", quantityMilli: 1000, unitPriceMinor: parseMinorAmount(input.amount), discountMinor: 0, taxRateBp: 0 }] : []
  const totals = computeQuoteTotals(itemInputs)
  const amountMinor = totals.totalMinor
  const currency = currencyCode(input.currency)
  const db = getUserDb()
  return db.transaction(async (tx) => {
    const [enquiry] = await tx.select().from(s.bdEnquiries).where(eq(s.bdEnquiries.id, input.enquiryId)).for("update")
    if (!enquiry || ["Closed - No Response", "Not Interested"].includes(enquiry.status)) throw new BusinessRuleError("This enquiry cannot receive a quotation.")
    const [company] = await tx.select().from(s.bdCompanies).where(eq(s.bdCompanies.id, enquiry.companyId))
    const quoteNumber = `QT-${input.quoteDate.slice(0, 4)}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`
    const [quote] = await tx.insert(s.bdQuotations).values({ organisationId: getCurrentOrgId()!, quoteNumber, companyId: enquiry.companyId, enquiryId: enquiry.id, serviceTypeId: input.serviceTypeId ? Number(input.serviceTypeId) : enquiry.serviceTypeId, quoteDate: input.quoteDate, validUntil: input.validUntil || null, description: clean(input.description), amountMinor, subtotalMinor: totals.subtotalMinor, discountMinor: totals.discountMinor, taxMinor: totals.taxMinor, currency, status: "Draft", createdBy: me.id }).returning()
    await tx.insert(s.bdQuotationItems).values(totals.lines.map((l, i) => ({ organisationId: getCurrentOrgId()!, quotationId: quote.id, lineNo: i + 1, description: l.description.slice(0, 500), quantityMilli: l.quantityMilli, unitPriceMinor: l.unitPriceMinor, discountMinor: l.discountMinor, taxRateBp: l.taxRateBp, grossMinor: l.grossMinor, taxMinor: l.taxMinor, totalMinor: l.totalMinor })))
    await tx.insert(s.bdQuotationHistory).values({ organisationId: getCurrentOrgId()!, quotationId: quote.id, fromStatus: null, toStatus: "Draft", actorId: me.id, reason: "Created" })
    if (enquiry.status !== "Work Confirmed") await tx.update(s.bdEnquiries).set({ status: "Quoted", updatedAt: new Date() }).where(eq(s.bdEnquiries.id, enquiry.id))
    await audit(tx, me, "quotation.create", "bd_quotation", quote.id, { quoteNumber, companyId: company?.id, amountMinor, subtotalMinor: totals.subtotalMinor, discountMinor: totals.discountMinor, taxMinor: totals.taxMinor, items: totals.lines.length, currency })
    return quote
  })
}

async function _decideQuotation(input: { quotationId: string; status: "Sent" | "Accepted" | "Rejected" | "Expired"; reason?: string }) {
  const me = await manage()
  input=decisionInput.parse(input)
  const db = getUserDb()
  return db.transaction(async (tx) => {
    const [quote] = await tx.select().from(s.bdQuotations).where(eq(s.bdQuotations.id, input.quotationId)).for("update")
    if (!quote) throw new BusinessRuleError("Quotation not found.")
    if (quote.status !== "Draft" && quote.status !== "Sent") throw new BusinessRuleError("This quotation has already been decided.")
    if (input.status === "Accepted" && quote.status !== "Sent") throw new BusinessRuleError("Send the quotation before accepting it.")
    if (input.status === "Accepted" && quote.validUntil && quote.validUntil < isoToday()) throw new BusinessRuleError("This quotation's validity date has passed. Mark it Expired and issue a new quotation.")
    if ((input.status === "Rejected" || input.status === "Expired") && !input.reason?.trim()) throw new BusinessRuleError("A reason is required to reject or expire a quotation.")
    await tx.update(s.bdQuotations).set({ status: input.status, updatedAt: new Date() }).where(eq(s.bdQuotations.id, quote.id))
    await tx.insert(s.bdQuotationHistory).values({ organisationId: getCurrentOrgId()!, quotationId: quote.id, fromStatus: quote.status, toStatus: input.status, reason: clean(input.reason, 500), actorId: me.id })
    let order: typeof s.bdWorkOrders.$inferSelect | undefined
    if (input.status === "Accepted") {
      const [enquiry] = await tx.select().from(s.bdEnquiries).where(eq(s.bdEnquiries.id, quote.enquiryId)).for("update")
      if (!enquiry) throw new BusinessRuleError("Enquiry not found.")
      const orderNumber = `WO-${isoToday().slice(0, 4)}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`
      ;[order] = await tx.insert(s.bdWorkOrders).values({ organisationId: getCurrentOrgId()!, orderNumber, companyId: quote.companyId, enquiryId: quote.enquiryId, quotationId: quote.id, description: quote.description, agreedAmountMinor: quote.amountMinor, currency: quote.currency, assigneeId: enquiry.assigneeId, status: "Not Started", createdBy: me.id }).returning()
      await tx.insert(s.bdWorkHistory).values({ organisationId: getCurrentOrgId()!, workOrderId: order.id, fromStatus: null, toStatus: "Not Started", actorId: me.id })
      await tx.update(s.bdEnquiries).set({ status: "Work Confirmed", updatedAt: new Date() }).where(eq(s.bdEnquiries.id, enquiry.id))
    }
    await audit(tx, me, "quotation.decision", "bd_quotation", quote.id, { from: quote.status, to: input.status, reason: clean(input.reason), workOrderId: order?.id ?? null, paymentCreated: false })
    return { quote, order }
  })
}

async function _updateWorkStatus(input: { workOrderId: string; status: (typeof import("./rules").WORK_STATUSES)[number]; actualEndDate?: string }) {
  const me = await requirePermission("bd:assigned:write")
  input=workInput.parse(input)
  const db = getUserDb()
  return db.transaction(async (tx) => {
    const [order] = await tx.select().from(s.bdWorkOrders).where(eq(s.bdWorkOrders.id, input.workOrderId)).for("update")
    if (!order) throw new BusinessRuleError("Work order not found.")
    if (me.role === "employee" && order.assigneeId !== me.id) throw new PermissionError()
    if (order.status === "Cancelled" || order.status === "Completed") throw new BusinessRuleError("Completed or cancelled work cannot be changed.")
    const actualEndDate = input.status === "Completed" ? input.actualEndDate || isoToday() : null
    await tx.update(s.bdWorkOrders).set({ status: input.status, actualEndDate, updatedAt: new Date() }).where(eq(s.bdWorkOrders.id, order.id))
    await tx.insert(s.bdWorkHistory).values({ organisationId: getCurrentOrgId()!, workOrderId: order.id, fromStatus: order.status, toStatus: input.status, actorId: me.id })
    await audit(tx, me, "work.status", "bd_work_order", order.id, { from: order.status, to: input.status, actualEndDate })
    return true
  })
}

async function _createInvoice(input: { workOrderId: string; invoiceNumber: string; invoiceDate: string; dueDate?: string; amount?: string }) {
  const me = await finance()
  input=invoiceInput.parse(input)
  const db = getUserDb()
  return db.transaction(async (tx) => {
    const [order] = await tx.select().from(s.bdWorkOrders).where(eq(s.bdWorkOrders.id, input.workOrderId)).for("update")
    if (!order || ["Cancelled", "Not Started"].includes(order.status)) throw new BusinessRuleError("Invoice requires started work.")
    const existingInvoices = await tx.select({ amountMinor: s.bdInvoices.amountMinor }).from(s.bdInvoices).where(eq(s.bdInvoices.workOrderId, order.id))
    const invoicedMinor = existingInvoices.reduce((sum, invoice) => sum + invoice.amountMinor, 0)
    // Blank amount = invoice whatever is still uninvoiced on the work order (supports staged/partial invoicing).
    const amountMinor = input.amount ? parseMinorAmount(input.amount) : order.agreedAmountMinor - invoicedMinor
    if (input.dueDate && input.dueDate < input.invoiceDate) throw new BusinessRuleError("The due date cannot be before the invoice date.")
    validateInvoiceTotal(amountMinor, invoicedMinor, order.agreedAmountMinor)
    const invoiceNumber = input.invoiceNumber.trim().slice(0, 80)
    if (!invoiceNumber) throw new BusinessRuleError("Invoice number is required.")
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.invoiceDate)) throw new BusinessRuleError("Choose a valid invoice date.")
    const [invoice] = await tx.insert(s.bdInvoices).values({ organisationId: getCurrentOrgId()!, invoiceNumber, companyId: order.companyId, workOrderId: order.id, invoiceDate: input.invoiceDate, dueDate: input.dueDate || null, amountMinor, currency: order.currency, status: "Issued", createdBy: me.id }).returning()
    await audit(tx, me, "invoice.create", "bd_invoice", invoice.id, { invoiceNumber, amountMinor, currency: order.currency, status: "Issued" })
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
    const [invoice] = await tx.select().from(s.bdInvoices).where(eq(s.bdInvoices.id, input.invoiceId)).for("update")
    if (!invoice) throw new BusinessRuleError("Invoice not found.")
    const [allocated] = await tx.select({ n: count() }).from(s.bdPaymentAllocations).where(eq(s.bdPaymentAllocations.invoiceId, invoice.id))
    if (Number(allocated.n) > 0) throw new BusinessRuleError("This invoice has payments allocated, so it can no longer be edited. Record a reversal to correct a payment.")
    const [order] = await tx.select().from(s.bdWorkOrders).where(eq(s.bdWorkOrders.id, invoice.workOrderId)).for("update")
    const others = await tx.select({ amountMinor: s.bdInvoices.amountMinor }).from(s.bdInvoices).where(and(eq(s.bdInvoices.workOrderId, order.id), sql`${s.bdInvoices.id} <> ${invoice.id}`))
    const invoicedByOthers = others.reduce((sum, x) => sum + x.amountMinor, 0)
    const amountMinor = parseMinorAmount(input.amount)
    validateInvoiceTotal(amountMinor, invoicedByOthers, order.agreedAmountMinor)
    const dueDate = input.dueDate || null
    if (dueDate && dueDate < input.invoiceDate) throw new BusinessRuleError("The due date cannot be before the invoice date.")
    const next = { invoiceNumber: input.invoiceNumber.trim().slice(0, 80), invoiceDate: input.invoiceDate, dueDate, amountMinor }
    const changes: Record<string, { from: unknown; to: unknown }> = {}
    for (const k of Object.keys(next) as (keyof typeof next)[]) if (invoice[k] !== next[k]) changes[k] = { from: invoice[k], to: next[k] }
    if (!Object.keys(changes).length) return { invoice, changed: false }
    const [updated] = await tx.update(s.bdInvoices).set(next).where(eq(s.bdInvoices.id, invoice.id)).returning()
    await audit(tx, me, "invoice.update", "bd_invoice", invoice.id, { invoiceNumber: updated.invoiceNumber, changes })
    return { invoice: updated, changed: true }
  })
}

async function netAllocated(tx: Tx, field: "payment" | "invoice", id: string, before?: string) {
  const condition = field === "payment" ? eq(s.bdPaymentAllocations.paymentId, id) : eq(s.bdPaymentAllocations.invoiceId, id)
  const rows = await tx.select({ id: s.bdPaymentAllocations.id, amount: s.bdPaymentAllocations.amountMinor, reversal: s.bdPaymentAllocations.reversesAllocationId, createdAt: s.bdPaymentAllocations.createdAt }).from(s.bdPaymentAllocations).where(condition)
  const cutoff = before ? new Date(`${before}T23:59:59.999+05:30`).getTime() : Infinity
  const visible = rows.filter((r) => new Date(r.createdAt).getTime() <= cutoff)
  return visible.reduce((sum, r) => sum + (r.reversal ? -r.amount : r.amount), 0)
}

async function _recordPayment(input: { companyId: string; paymentDate: string; amount: string; currency: string; method?: string; reference?: string; notes?: string; idempotencyKey: string; allocations: { invoiceId: string; amount: string }[] }) {
  const me = await finance()
  input=paymentInput.parse(input)
  const amountMinor = parseMinorAmount(input.amount)
  const currency = currencyCode(input.currency)
  const idempotencyKey = input.idempotencyKey.trim().slice(0, 100)
  if (!idempotencyKey) throw new BusinessRuleError("Payment submission key is required.")
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.paymentDate)) throw new BusinessRuleError("Choose a valid payment date.")
  if (input.paymentDate > isoToday()) throw new BusinessRuleError("The payment received date cannot be in the future.")
  const allocations = input.allocations.filter((a) => a.invoiceId).map((a) => ({ invoiceId: a.invoiceId, amountMinor: parseMinorAmount(a.amount) }))
  const allocatedTotal = allocations.reduce((sum, a) => sum + a.amountMinor, 0)
  if (allocatedTotal > amountMinor) throw new BusinessRuleError("Allocations exceed the payment amount.")
  const db = getUserDb()
  return db.transaction(async (tx) => {
    const [old] = await tx.select().from(s.bdPayments).where(eq(s.bdPayments.idempotencyKey, idempotencyKey))
    if (old) {
      const priorAllocations = await tx.select({ invoiceId: s.bdPaymentAllocations.invoiceId, amountMinor: s.bdPaymentAllocations.amountMinor }).from(s.bdPaymentAllocations).where(eq(s.bdPaymentAllocations.paymentId, old.id)).orderBy(asc(s.bdPaymentAllocations.invoiceId), asc(s.bdPaymentAllocations.amountMinor))
      const requestedAllocations = allocations.map((x) => x).sort((a, b) => a.invoiceId.localeCompare(b.invoiceId) || a.amountMinor - b.amountMinor)
      const sameAllocations = priorAllocations.length === requestedAllocations.length && priorAllocations.every((x, i) => x.invoiceId === requestedAllocations[i].invoiceId && x.amountMinor === requestedAllocations[i].amountMinor)
      const sameSubmission = old.recordedBy === me.id && old.companyId === input.companyId && old.paymentDate === input.paymentDate && old.amountMinor === amountMinor && old.currency === currency && old.method === (clean(input.method, 80) ?? null) && old.reference === (clean(input.reference, 120) ?? null) && old.notes === (clean(input.notes) ?? null) && sameAllocations
      if (!sameSubmission) throw new BusinessRuleError("This payment submission key was already used for a different payment.")
      return old
    }
    const [company] = await tx.select().from(s.bdCompanies).where(eq(s.bdCompanies.id, input.companyId)).for("update")
    if (!company) throw new BusinessRuleError("Company not found.")
    const [payment] = await tx.insert(s.bdPayments).values({ organisationId: getCurrentOrgId()!, companyId: company.id, paymentDate: input.paymentDate, amountMinor, currency, method: clean(input.method, 80), reference: clean(input.reference, 120), notes: clean(input.notes), idempotencyKey, recordedBy: me.id }).returning()
    for (const allocation of allocations) {
      const [invoice] = await tx.select().from(s.bdInvoices).where(eq(s.bdInvoices.id, allocation.invoiceId)).for("update")
      if (!invoice || invoice.companyId !== company.id || invoice.currency !== currency) throw new BusinessRuleError("Each allocation must match this company and currency.")
      const [paymentNet, invoiceNet] = await Promise.all([netAllocated(tx, "payment", payment.id), netAllocated(tx, "invoice", invoice.id)])
      validateAllocation(allocation.amountMinor, amountMinor - paymentNet, invoice.amountMinor - invoiceNet)
      await tx.insert(s.bdPaymentAllocations).values({ organisationId: getCurrentOrgId()!, paymentId: payment.id, invoiceId: invoice.id, amountMinor: allocation.amountMinor, allocatedAt: new Date(), createdBy: me.id })
    }
    await audit(tx, me, "payment.record", "bd_payment", payment.id, { companyId: company.id, amountMinor, currency, allocations: allocations.map((a) => ({ ...a })), unappliedMinor: amountMinor - allocatedTotal })
    return payment
  })
}

async function _reversePayment(paymentId: string, reason: string) {
  const me = await finance()
  paymentId=z.uuid().parse(paymentId); reason=z.string().trim().min(1).max(1000).parse(reason)
  if (!reason.trim()) throw new BusinessRuleError("A reason is required for a financial reversal.")
  const db = getUserDb()
  return db.transaction(async (tx) => {
    const [payment] = await tx.select().from(s.bdPayments).where(eq(s.bdPayments.id, paymentId)).for("update")
    if (!payment || payment.reversesPaymentId) throw new BusinessRuleError("Payment not found or already a reversal.")
    const [existing] = await tx.select().from(s.bdPayments).where(eq(s.bdPayments.reversesPaymentId, payment.id))
    if (existing) throw new BusinessRuleError("This payment has already been reversed.")
    const reversalKey = `reverse-${payment.id}`
    const [reversal] = await tx.insert(s.bdPayments).values({ organisationId: getCurrentOrgId()!, companyId: payment.companyId, paymentDate: isoToday(), amountMinor: payment.amountMinor, currency: payment.currency, notes: reason.trim(), idempotencyKey: reversalKey, reversesPaymentId: payment.id, recordedBy: me.id }).returning()
    const allocations = await tx.select().from(s.bdPaymentAllocations).where(eq(s.bdPaymentAllocations.paymentId, payment.id))
    for (const allocation of allocations) {
      const [already] = await tx.select({ id: s.bdPaymentAllocations.id }).from(s.bdPaymentAllocations).where(eq(s.bdPaymentAllocations.reversesAllocationId, allocation.id))
      if (!already) await tx.insert(s.bdPaymentAllocations).values({ organisationId: getCurrentOrgId()!, paymentId: payment.id, invoiceId: allocation.invoiceId, amountMinor: allocation.amountMinor, allocatedAt: new Date(), reversesAllocationId: allocation.id, createdBy: me.id })
    }
    await audit(tx, me, "payment.reverse", "bd_payment", payment.id, { reversalId: reversal.id, reason: reason.trim(), amountMinor: payment.amountMinor, currency: payment.currency })
    return reversal
  })
}

async function _listInvoices(companyId?: string) {
  const me = await requirePermission("bd:view")
  const db = getUserDb()
  return db.select({ invoice: s.bdInvoices, company: s.bdCompanies, work: s.bdWorkOrders }).from(s.bdInvoices).innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdInvoices.companyId)).innerJoin(s.bdWorkOrders, eq(s.bdWorkOrders.id, s.bdInvoices.workOrderId))
    .where(and(
      companyId ? eq(s.bdInvoices.companyId, companyId) : undefined,
      me.role === "employee" ? eq(s.bdWorkOrders.assigneeId, me.id) : undefined,
    ))
    .orderBy(desc(s.bdInvoices.invoiceDate)).limit(200)
}

async function _workDetail(workOrderId: string) {
  const me=await requirePermission("bd:view"), db=getUserDb()
  if (!z.uuid().safeParse(workOrderId).success) return null
  const [work]=await db.select({work:s.bdWorkOrders,company:s.bdCompanies,quote:s.bdQuotations}).from(s.bdWorkOrders)
    .innerJoin(s.bdCompanies,eq(s.bdCompanies.id,s.bdWorkOrders.companyId)).innerJoin(s.bdQuotations,eq(s.bdQuotations.id,s.bdWorkOrders.quotationId)).where(eq(s.bdWorkOrders.id,workOrderId))
  if(!work) return null
  if(me.role==="employee"&&work.work.assigneeId!==me.id) throw new PermissionError()
  const invoices=await db.select().from(s.bdInvoices).where(eq(s.bdInvoices.workOrderId,workOrderId)).orderBy(desc(s.bdInvoices.invoiceDate))
  return { ...work, invoices }
}

async function _invoiceBalance(invoiceId: string, periodEnd = isoToday()) {
  const me = await requirePermission("bd:view")
  if (!z.uuid().safeParse(invoiceId).success || !/^\d{4}-\d{2}-\d{2}$/.test(periodEnd)) return null
  const db = getUserDb()
  const [row] = await db.select({ invoice: s.bdInvoices, work: s.bdWorkOrders }).from(s.bdInvoices).innerJoin(s.bdWorkOrders, eq(s.bdWorkOrders.id, s.bdInvoices.workOrderId)).where(eq(s.bdInvoices.id, invoiceId))
  if (!row) return null
  if (me.role === "employee" && row.work.assigneeId !== me.id) throw new PermissionError()
  const allocations = await db.select({ allocation: s.bdPaymentAllocations, payment: s.bdPayments }).from(s.bdPaymentAllocations).innerJoin(s.bdPayments, eq(s.bdPayments.id, s.bdPaymentAllocations.paymentId)).where(eq(s.bdPaymentAllocations.invoiceId, invoiceId))
  const cutoff = new Date(`${periodEnd}T23:59:59.999+05:30`).getTime()
  const known = allocations.filter((x) => x.payment.paymentDate <= periodEnd && new Date(x.allocation.allocatedAt).getTime() <= cutoff && new Date(x.allocation.createdAt).getTime() <= cutoff)
  const net = known.reduce((sum, x) => sum + (x.allocation.reversesAllocationId ? -x.allocation.amountMinor : x.allocation.amountMinor), 0)
  return { invoice: row.invoice, outstandingMinor: Math.max(row.invoice.amountMinor - net, 0), allocatedMinor: net, periodEnd }
}

async function _invoiceRegister(companyId?: string) {
  const items=await listInvoices(companyId ? z.uuid().parse(companyId) : undefined)
  const ids=items.map((x)=>x.invoice.id)
  const allocations=ids.length?await getUserDb().select({allocation:s.bdPaymentAllocations,payment:s.bdPayments}).from(s.bdPaymentAllocations).innerJoin(s.bdPayments,eq(s.bdPayments.id,s.bdPaymentAllocations.paymentId)).where(inArray(s.bdPaymentAllocations.invoiceId,ids)):[]
  const end=isoToday(), cutoff=new Date(`${end}T23:59:59.999+05:30`).getTime()
  return items.map((item)=>{
    const events=allocations.filter((x)=>x.allocation.invoiceId===item.invoice.id&&x.payment.paymentDate<=end&&new Date(x.allocation.createdAt).getTime()<=cutoff&&new Date(x.allocation.allocatedAt).getTime()<=cutoff)
    const allocatedMinor=events.reduce((sum,x)=>sum+(x.allocation.reversesAllocationId?-x.allocation.amountMinor:x.allocation.amountMinor),0)
    const outstandingMinor=Math.max(item.invoice.amountMinor-allocatedMinor,0)
    const status=outstandingMinor===0?"Paid":allocatedMinor>0?"Partially paid":item.invoice.dueDate&&item.invoice.dueDate<end?"Overdue":"Outstanding"
    return {...item,allocatedMinor,outstandingMinor,status}
  })
}

/**
 * Payments that still have an unallocated balance (not a reversal, not itself reversed), keyset-paged on (payment date, id).
 * The balance is computed in SQL so filtering happens before paging (the old version filtered the newest 300 rows in memory).
 */
async function _unallocatedPayments(opts: { companyId?: string; cursor?: string | null } = {}) {
  const me = await requirePermission("bd:view"), db = getUserDb()
  if (me.role === "employee") return { ...finishKeysetPage<{ payment: typeof s.bdPayments.$inferSelect; company: typeof s.bdCompanies.$inferSelect; unallocatedMinor: number }>([], PAGE_SIZE, "next", false, () => "", () => "") }
  const { dir, cursor: cur } = parseDirCursor(opts.cursor)
  const allocated = sql<number>`coalesce((select sum(case when a.reverses_allocation_id is not null then -a.amount_minor else a.amount_minor end) from bd_payment_allocations a where a.payment_id = ${s.bdPayments.id}), 0)`
  const where = and(
    sql`${s.bdPayments.reversesPaymentId} is null`,
    sql`not exists (select 1 from bd_payments r where r.reverses_payment_id = ${s.bdPayments.id})`,
    sql`${s.bdPayments.amountMinor} - ${allocated} > 0`,
    opts.companyId ? eq(s.bdPayments.companyId, z.uuid().parse(opts.companyId)) : undefined,
  )
  const size = PAGE_SIZE, back = queryDescending(true, dir)
  const rows = await db.select({ payment: s.bdPayments, company: s.bdCompanies, allocatedMinor: allocated }).from(s.bdPayments).innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdPayments.companyId))
    .where(and(where, keysetPredicate(s.bdPayments.paymentDate, s.bdPayments.id, cur, dir, true, "date")))
    .orderBy(back ? desc(s.bdPayments.paymentDate) : asc(s.bdPayments.paymentDate), back ? desc(s.bdPayments.id) : asc(s.bdPayments.id)).limit(size + 1)
  const page = finishKeysetPage(rows, size, dir, !!cur, (r) => r.payment.paymentDate, (r) => r.payment.id)
  return { ...page, rows: page.rows.map((x) => ({ payment: x.payment, company: x.company, unallocatedMinor: Math.max(x.payment.amountMinor - Number(x.allocatedMinor), 0) })) }
}

async function _listQuotes() {
  const me = await requirePermission("bd:view")
  const db = getUserDb()
  const assigned = me.role === "employee"
    ? db.select({ id: s.bdEnquiries.id }).from(s.bdEnquiries).where(eq(s.bdEnquiries.assigneeId, me.id))
    : null
  return db.select({ quote: s.bdQuotations, company: s.bdCompanies }).from(s.bdQuotations).innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdQuotations.companyId))
    .where(assigned ? inArray(s.bdQuotations.enquiryId, assigned) : undefined)
    .orderBy(desc(s.bdQuotations.quoteDate)).limit(200)
}

async function _listWork() {
  const me = await requirePermission("bd:view")
  return getUserDb().select({ work: s.bdWorkOrders, company: s.bdCompanies }).from(s.bdWorkOrders).innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdWorkOrders.companyId))
    .where(me.role === "employee" ? eq(s.bdWorkOrders.assigneeId, me.id) : undefined)
    .orderBy(desc(s.bdWorkOrders.createdAt)).limit(200)
}

async function _dashboardData() {
  const me = await requirePermission("bd:view")
  const db = getUserDb()
  let enquiries = await db.select().from(s.bdEnquiries)
  let work = await db.select().from(s.bdWorkOrders)
  if (me.role === "employee") { enquiries = enquiries.filter((x) => x.assigneeId === me.id); work = work.filter((x) => x.assigneeId === me.id) }
  let followups = await db.select().from(s.bdFollowUpTasks).where(eq(s.bdFollowUpTasks.status, "Pending"))
  if (me.role === "employee") {
    const enquiryIds = new Set(enquiries.map((x) => x.id))
    followups = followups.filter((x) => enquiryIds.has(x.enquiryId))
  }
  let quotes = await db.select().from(s.bdQuotations)
  let invoices = await db.select().from(s.bdInvoices)
  let allocations = await db.select({ allocation: s.bdPaymentAllocations, payment: s.bdPayments }).from(s.bdPaymentAllocations).innerJoin(s.bdPayments, eq(s.bdPayments.id, s.bdPaymentAllocations.paymentId))
  if (me.role === "employee") {
    const enquiryIds=new Set(enquiries.map((x)=>x.id)), workIds=new Set(work.map((x)=>x.id))
    quotes=quotes.filter((x)=>enquiryIds.has(x.enquiryId))
    invoices=invoices.filter((x)=>workIds.has(x.workOrderId))
    const invoiceIds=new Set(invoices.map((x)=>x.id))
    allocations=allocations.filter((x)=>invoiceIds.has(x.allocation.invoiceId))
  }
  const services = await db.select().from(s.bdServiceTypes)
  const sources = await db.select().from(s.bdLeadSources)
  const todayDate = isoToday()
  const currencyList = [...new Set([...quotes.map((x) => x.currency), ...invoices.map((x) => x.currency)])].sort()
  const financial = currencyList.map((currency) => {
    const inv = invoices.filter((x) => x.currency === currency)
    const outstanding = outstandingAsOf(inv, allocations, todayDate)
    const collected = allocations.filter((x) => x.payment.currency === currency && x.payment.paymentDate === todayDate && !x.payment.reversesPaymentId).reduce((sum, x) => sum + (x.allocation.reversesAllocationId ? -x.allocation.amountMinor : x.allocation.amountMinor), 0)
    return { currency, invoicedMinor: inv.reduce((sum, x) => sum + x.amountMinor, 0), collectedMinor: collected, outstandingMinor: outstanding }
  })
  // Chart series: last 6 calendar months (IST), money in major units per currency - currencies are never combined.
  const months = lastMonths(todayDate, 6)
  const monthOf = (date: string) => date.slice(0, 7)
  const sourceName = new Map(sources.map((x) => [x.id, x.name]))
  const serviceName = new Map(services.map((x) => [x.id, x.name]))
  const sourceTotals = new Map<string, number>()
  for (const e of enquiries) { const n = (e.leadSourceId && sourceName.get(e.leadSourceId)) || "Unspecified"; sourceTotals.set(n, (sourceTotals.get(n) ?? 0) + 1) }
  const rankedSources = [...sourceTotals.entries()].sort((a, b) => b[1] - a[1])
  const topSources = rankedSources.slice(0, rankedSources.length > 5 ? 4 : 5).map(([n]) => n)
  const sourceBucket = (e: (typeof enquiries)[number]) => { const n = (e.leadSourceId && sourceName.get(e.leadSourceId)) || "Unspecified"; return topSources.includes(n) ? n : "Other" }
  const sourceSeries = [...topSources, ...(rankedSources.length > 5 ? ["Other"] : [])].map((label, i) => ({ key: `s${i + 1}`, label }))
  const enquiryTrend = months.map((m) => {
    const row: Record<string, string | number> = { label: m.label }
    for (const s of sourceSeries) row[s.key] = enquiries.filter((e) => monthOf(e.enquiryDate) === m.key && sourceBucket(e) === s.label).length
    return row
  })
  const moneyTrend = months.map((m) => {
    const row: Record<string, string | number> = { label: m.label }
    for (const c of currencyList) {
      row[`invoiced_${c}`] = invoices.filter((x) => x.currency === c && monthOf(x.invoiceDate) === m.key).reduce((a, x) => a + x.amountMinor, 0) / 100
      row[`collected_${c}`] = allocations.filter((x) => x.payment.currency === c && monthOf(x.payment.paymentDate) === m.key).reduce((a, x) => a + (x.allocation.reversesAllocationId ? -x.allocation.amountMinor : x.allocation.amountMinor), 0) / 100
    }
    return row
  })
  const nonDraftQuotes = quotes.filter((x) => x.status !== "Draft")
  const pipeline = [
    ["Enquiries", enquiries.length],
    ["Interested or later", enquiries.filter((x) => ["Interested", "Quoted", "Work Confirmed"].includes(x.status)).length],
    ["Quotes sent", nonDraftQuotes.length],
    ["Quotes accepted", quotes.filter((x) => x.status === "Accepted").length],
    ["Work orders", work.length],
    ["Work completed", work.filter((x) => x.status === "Completed").length],
    ["Invoices", invoices.length],
  ].map(([label, total]) => ({ label: label as string, total: total as number, pctOfEnquiries: enquiries.length ? Math.round(((total as number) / enquiries.length) * 100) : null }))
  const statusBreakdown = ENQUIRY_STATUSES.map((status) => ({ status, enquiries: enquiries.filter((x) => x.status === status).length }))
  const serviceRows = [...new Set(enquiries.map((e) => (e.serviceTypeId && serviceName.get(e.serviceTypeId)) || "Unspecified"))].map((service) => {
    const ids = new Set(enquiries.filter((e) => ((e.serviceTypeId && serviceName.get(e.serviceTypeId)) || "Unspecified") === service).map((e) => e.id))
    return { service, enquiries: ids.size, quoted: new Set(nonDraftQuotes.filter((q) => ids.has(q.enquiryId)).map((q) => q.enquiryId)).size }
  }).sort((a, b) => b.enquiries - a.enquiries).slice(0, 8)
  return {
    today: todayDate,
    counts: {
      new: enquiries.filter((x) => x.status === "New").length,
      interested: enquiries.filter((x) => x.status === "Interested").length,
      notInterested: enquiries.filter((x) => x.status === "Not Interested").length,
      closedNoResponse: enquiries.filter((x) => x.status === "Closed - No Response").length,
      dueToday: followups.filter((x) => x.scheduledDate === todayDate).length,
      overdue: followups.filter((x) => x.scheduledDate < todayDate).length,
      quotesSent: quotes.filter((x) => x.status === "Sent").length,
      quotesAccepted: quotes.filter((x) => x.status === "Accepted").length,
      workInProgress: work.filter((x) => x.status === "In Progress").length,
      workCompleted: work.filter((x) => x.status === "Completed").length,
    },
    financial,
    currencies: currencyList,
    services: services.filter((x) => x.active),
    sources: sources.filter((x) => x.active),
    charts: { enquiryTrend, sourceSeries, sourceTotals: rankedSources.map(([label, value]) => ({ label, value })), moneyTrend, pipeline, statusBreakdown, serviceRows },
  }
}

/** The last `n` calendar months ending with the month of `isoDate`, oldest first. */
function lastMonths(isoDate: string, n: number) {
  const [y, m] = isoDate.split("-").map(Number)
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - (n - 1 - i), 1))
    return { key: d.toISOString().slice(0, 7), label: d.toLocaleString("en-IN", { month: "short", year: "2-digit", timeZone: "UTC" }) }
  })
}

function localDate(date: Date) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(date)
}

/** Query-backed BD slice for the combined MIS; source and employee dimensions stay BD-only. */
async function _bdReport(from: string, to: string) {
  const me=await requirePermission("bd:view"), db=getUserDb()
  const [allEnquiries, followUps, tasks, quotes, quoteHistory, work, workHistory, invoices, allocations, sources, services, users]=await Promise.all([
    db.select().from(s.bdEnquiries),
    // Follow-ups are only ever read for the report period: filter by actual_date in SQL instead of loading every historical follow-up.
    db.select().from(s.bdFollowUps).where(and(gte(s.bdFollowUps.actualDate, from), lte(s.bdFollowUps.actualDate, to))),
    // Only pending tasks are ever used (for overdue/upcoming counts): filter in SQL.
    db.select().from(s.bdFollowUpTasks).where(eq(s.bdFollowUpTasks.status, "Pending")),
    db.select().from(s.bdQuotations), db.select().from(s.bdQuotationHistory), db.select().from(s.bdWorkOrders), db.select().from(s.bdWorkHistory),
    // Invoices after the period end are never needed for outstanding/issued calculations.
    db.select().from(s.bdInvoices).where(lte(s.bdInvoices.invoiceDate, to)),
    // Only payments on or before the period end can contribute to collected/outstanding figures.
    db.select({allocation:s.bdPaymentAllocations,payment:s.bdPayments}).from(s.bdPaymentAllocations).innerJoin(s.bdPayments,eq(s.bdPayments.id,s.bdPaymentAllocations.paymentId)).where(lte(s.bdPayments.paymentDate, to)),
    db.select().from(s.bdLeadSources), db.select().from(s.bdServiceTypes), db.select({id:s.user.id,name:s.user.name}).from(s.user),
  ])
  let enquiries=allEnquiries
  let scopedWork=work
  if(me.role==="employee") {
    enquiries=enquiries.filter((x)=>x.assigneeId===me.id)
    scopedWork=work.filter((x)=>x.assigneeId===me.id)
  }
  const enquiryIds=new Set(enquiries.map((x)=>x.id)), workIds=new Set(scopedWork.map((x)=>x.id))
  const scopedQuotes=quotes.filter((x)=>enquiryIds.has(x.enquiryId))
  const scopedInvoices=invoices.filter((x)=>workIds.has(x.workOrderId))
  const invoiceIds=new Set(scopedInvoices.map((x)=>x.id))
  const scopedAllocations=allocations.filter((x)=>invoiceIds.has(x.allocation.invoiceId))
  const selected=(date:string)=>date>=from&&date<=to
  const selectedEvents=(date:Date)=>selected(localDate(date))
  const newEnquiries=enquiries.filter((x)=>selected(x.enquiryDate))
  const periodFollowups=followUps.filter((x)=>enquiryIds.has(x.enquiryId)&&selected(x.actualDate))
  const periodQuotes=scopedQuotes.filter((x)=>selected(x.quoteDate))
  const quoteIds=new Set(scopedQuotes.map((x)=>x.id))
  const accepted=quoteHistory.filter((x)=>quoteIds.has(x.quotationId)&&x.toStatus==="Accepted"&&selectedEvents(x.changedAt))
  const periodWorkHistory=workHistory.filter((x)=>workIds.has(x.workOrderId)&&selectedEvents(x.changedAt))
  const periodInvoices=scopedInvoices.filter((x)=>selected(x.invoiceDate))
  const periodEndTs=new Date(`${to}T23:59:59.999+05:30`).getTime()
  const byCurrency=[...new Set([...scopedInvoices.map((x)=>x.currency),...scopedQuotes.map((x)=>x.currency)])].sort().map((currency)=>{
    const inv=scopedInvoices.filter((x)=>x.currency===currency&&x.invoiceDate<=to)
    const outstanding=inv.reduce((sum,invoice)=>{
      const rows=scopedAllocations.filter((x)=>x.allocation.invoiceId===invoice.id&&x.payment.paymentDate<=to&&new Date(x.allocation.allocatedAt).getTime()<=periodEndTs&&new Date(x.allocation.createdAt).getTime()<=periodEndTs)
      const net=rows.reduce((v,x)=>v+(x.allocation.reversesAllocationId?-x.allocation.amountMinor:x.allocation.amountMinor),0)
      return sum+Math.max(invoice.amountMinor-net,0)
    },0)
    const collected=scopedAllocations.reduce((sum,x)=>{
      const collectionDate=x.allocation.reversesAllocationId?localDate(x.allocation.allocatedAt):x.payment.paymentDate
      if(x.payment.currency!==currency||!selected(collectionDate)||new Date(x.allocation.allocatedAt).getTime()>periodEndTs||new Date(x.allocation.createdAt).getTime()>periodEndTs)return sum
      return sum+(x.allocation.reversesAllocationId?-x.allocation.amountMinor:x.allocation.amountMinor)
    },0)
    const invoiced=periodInvoices.filter((x)=>x.currency===currency).reduce((sum,x)=>sum+x.amountMinor,0)
    const overdue=inv.filter((invoice)=>invoice.dueDate&&invoice.dueDate<to).reduce((count,invoice)=>{
      const net=scopedAllocations.filter((x)=>x.allocation.invoiceId===invoice.id&&x.payment.paymentDate<=to&&new Date(x.allocation.createdAt).getTime()<=periodEndTs&&new Date(x.allocation.allocatedAt).getTime()<=periodEndTs).reduce((v,x)=>v+(x.allocation.reversesAllocationId?-x.allocation.amountMinor:x.allocation.amountMinor),0)
      return count+(invoice.amountMinor-net>0?1:0)
    },0)
    return {currency,invoicedMinor:invoiced,collectedMinor:collected,outstandingMinor:outstanding,overdueInvoices:overdue}
  })
  const groupCount=(field:"leadSourceId"|"serviceTypeId"|"assigneeId",rows=newEnquiries)=>{
    const names=field==="leadSourceId"?sources:field==="serviceTypeId"?services:users
    return names.map((item)=>({id:item.id,name:item.name,count:rows.filter((x)=>x[field]===item.id).length})).filter((x)=>x.count).sort((a,b)=>b.count-a.count)
  }
  const pendingTasks=tasks.filter((x)=>x.status==="Pending"&&enquiryIds.has(x.enquiryId))
  const upcoming=pendingTasks.filter((x)=>x.scheduledDate===to).length
  const overdueTasks=pendingTasks.filter((x)=>x.scheduledDate<to).length
  const eventCount=(rows:typeof periodFollowups,outcome:string)=>rows.filter((x)=>x.outcome===outcome).length
  return {
    period:{from,to},
    enquiries:{received:newEnquiries.length,interested:newEnquiries.filter((x)=>x.status==="Interested").length,notInterested:newEnquiries.filter((x)=>x.status==="Not Interested").length,closedNoResponse:newEnquiries.filter((x)=>x.status==="Closed - No Response").length},
    followUps:{completed:periodFollowups.length,noResponse:eventCount(periodFollowups,"No Response"),callback:eventCount(periodFollowups,"Callback Requested"),due:upcoming,overdue:overdueTasks},
    quotations:{created:periodQuotes.length,sent:periodQuotes.filter((x)=>x.status==="Sent").length,accepted:accepted.length,rejected:periodQuotes.filter((x)=>x.status==="Rejected").length},
    work:{started:periodWorkHistory.filter((x)=>x.toStatus==="In Progress").length,completed:periodWorkHistory.filter((x)=>x.toStatus==="Completed").length,inProgress:scopedWork.filter((x)=>x.status==="In Progress").length},
    invoices:{issued:periodInvoices.length,overdue:byCurrency.reduce((sum,x)=>sum+x.overdueInvoices,0)},
    finance:byCurrency,
    bySource:groupCount("leadSourceId"),byService:groupCount("serviceTypeId"),byEmployee:groupCount("assigneeId"),
  }
}

async function _addSetting(list: "service" | "source", name: string) {
  const me = await requirePermission("bd:settings")
  list=z.enum(["service","source"]).parse(list); name=z.string().trim().min(1).max(120).parse(name)
  const value = name.trim().slice(0, 120)
  if (!value) throw new BusinessRuleError("A setting name is required.")
  const db = getUserDb()
  if (list === "service") await db.insert(s.bdServiceTypes).values({ organisationId: getCurrentOrgId()!, name: value }).onConflictDoNothing()
  else await db.insert(s.bdLeadSources).values({ organisationId: getCurrentOrgId()!, name: value }).onConflictDoNothing()
  await db.insert(s.auditLogs).values({ organisationId: getCurrentOrgId()!, userId: me.id, userEmail: me.email, action: `bd.${list}_setting.add`, entity: `bd_${list}_setting`, details: { name: value } })
}


// ───────────────────────────── editing, history, pagination and finance registers

export const PAGE_SIZE = 50
export const HISTORY_PAGE_SIZE = 25
const EXPORT_LIMIT = 50_000
const like = (search: string) => `%${search.trim().replace(/[\\%_]/g, "\\$&")}%`
type Changes = Record<string, { from: unknown; to: unknown }>
function diff(before: Record<string, unknown>, after: Record<string, unknown>): Changes {
  const out: Changes = {}
  for (const [k, v] of Object.entries(after)) if (v !== undefined && (before[k] ?? null) !== (v ?? null)) out[k] = { from: before[k] ?? null, to: v ?? null }
  return out
}
/** Partial update helper: an omitted field (undefined) means "leave unchanged"; an empty string clears it. */
const opt = <T>(v: string | undefined, f: (x: string) => T) => (v === undefined ? undefined : f(v))
const phoneMatch = (phone: string) => sql`regexp_replace(lower(coalesce(${s.bdCompanies.phone}, '')), '[\s()-]+', '', 'g') = ${phone}`

const companyUpdateInput = companyInput.extend({ companyId: z.uuid() })
async function _updateCompany(input: z.input<typeof companyUpdateInput>) {
  const me = await manage()
  const parsed = companyUpdateInput.parse(input)
  const db = getUserDb()
  return db.transaction(async (tx) => {
    const [company] = await tx.select().from(s.bdCompanies).where(eq(s.bdCompanies.id, parsed.companyId)).for("update")
    if (!company) throw new BusinessRuleError("Company not found.")
    const next = { name: parsed.name.trim().slice(0, 180), industry: opt(parsed.industry, (v) => clean(v, 120)), contact: opt(parsed.contact, (v) => clean(v, 180)), phone: opt(parsed.phone, (v) => clean(v, 80)), email: opt(parsed.email, (v) => clean(v, 180)?.toLowerCase() ?? null), address: opt(parsed.address, (v) => clean(v, 600)), notes: opt(parsed.notes, (v) => clean(v)) }
    const changes = diff(company as unknown as Record<string, unknown>, next)
    const set = Object.fromEntries(Object.keys(changes).map((k) => [k, next[k as keyof typeof next]]))
    if (!Object.keys(changes).length) return { company, changed: false, possibleDuplicate: null as string | null }
    const normalizedPhone = normaliseContact(next.phone ?? company.phone)
    const email = next.email === undefined ? company.email : next.email
    const [dup] = await tx.select({ id: s.bdCompanies.id }).from(s.bdCompanies).where(and(sql`${s.bdCompanies.id} <> ${company.id}`, or(
      sql`lower(${s.bdCompanies.name}) = ${next.name.toLowerCase()}`,
      normalizedPhone ? phoneMatch(normalizedPhone) : undefined,
      email ? sql`lower(coalesce(${s.bdCompanies.email}, '')) = ${email}` : undefined,
    ))).limit(1)
    const [updated] = await tx.update(s.bdCompanies).set({ ...set, updatedAt: new Date() }).where(eq(s.bdCompanies.id, company.id)).returning()
    await tx.insert(s.bdCompanyHistory).values({ organisationId: getCurrentOrgId()!, companyId: company.id, changes, actorId: me.id })
    await audit(tx, me, "company.update", "bd_company", company.id, { changes, possibleDuplicateOf: dup?.id ?? null })
    return { company: updated, changed: true, possibleDuplicate: dup?.id ?? null }
  })
}

/** Duplicate candidates for a company (exact name, normalised phone or email). Used before creation to warn the user. */
async function _findCompanyDuplicates(input: { name?: string; phone?: string; email?: string }) {
  await requirePermission("bd:view")
  const name = input.name?.trim().toLowerCase(), phone = normaliseContact(input.phone), email = input.email?.trim().toLowerCase()
  const conds = [name ? sql`lower(${s.bdCompanies.name}) = ${name}` : undefined, phone ? phoneMatch(phone) : undefined, email ? sql`lower(coalesce(${s.bdCompanies.email}, '')) = ${email}` : undefined].filter((x): x is SQL => Boolean(x))
  if (!conds.length) return []
  return getUserDb().select({ id: s.bdCompanies.id, name: s.bdCompanies.name, phone: s.bdCompanies.phone, email: s.bdCompanies.email }).from(s.bdCompanies).where(or(...conds)).limit(10)
}

const STAFF_SETTABLE_STATUSES = ["New", "Follow-up Required", "Interested", "Not Interested"] as const
const enquiryUpdateInput = z.object({ enquiryId: z.uuid(), contact: z.string().max(180).optional(), phone: phoneField, email: z.union([z.literal(""), z.email()]).optional(), leadSourceId: settingId, serviceTypeId: settingId, description: z.string().trim().min(1).max(4000).optional(), assigneeId: z.string().max(64).optional(), priority: z.enum(["low", "normal", "high"]).optional(), notes: z.string().max(4000).optional(), status: z.enum(ENQUIRY_STATUSES).optional(), reason: z.string().max(500).optional() })
async function _updateEnquiry(input: z.input<typeof enquiryUpdateInput>) {
  const me = await requirePermission("bd:assigned:write")
  const p = enquiryUpdateInput.parse(input)
  const staff = can(me.role, "bd:manage")
  const db = getUserDb()
  return db.transaction(async (tx) => {
    const [enquiry] = await tx.select().from(s.bdEnquiries).where(eq(s.bdEnquiries.id, p.enquiryId)).for("update")
    if (!enquiry) throw new BusinessRuleError("Enquiry not found.")
    if (!staff && enquiry.assigneeId !== me.id) throw new PermissionError()
    // Employees may update notes and priority on their own enquiries; everything else is a manager/admin change.
    const next: Record<string, unknown> = staff
      ? { contact: opt(p.contact, (v) => clean(v, 180)), phone: opt(p.phone, (v) => clean(v, 80)), email: opt(p.email, (v) => clean(v, 180)?.toLowerCase() ?? null), leadSourceId: opt(p.leadSourceId, (v) => (v ? Number(v) : null)), serviceTypeId: opt(p.serviceTypeId, (v) => (v ? Number(v) : null)), description: opt(p.description, (v) => clean(v)), assigneeId: opt(p.assigneeId, (v) => clean(v, 64)), priority: p.priority, notes: opt(p.notes, (v) => clean(v)) }
      : { priority: p.priority, notes: opt(p.notes, (v) => clean(v)) }
    if (p.status && p.status !== enquiry.status) {
      if (!staff) throw new PermissionError()
      if (!(STAFF_SETTABLE_STATUSES as readonly string[]).includes(p.status)) throw new BusinessRuleError("Quoted and Work Confirmed are set by quotations; closed enquiries are reopened with a reason.")
      if (["Quoted", "Work Confirmed", "Closed - No Response"].includes(enquiry.status)) throw new BusinessRuleError("This enquiry's status is controlled by its quotation/follow-up workflow.")
      if (!p.reason?.trim()) throw new BusinessRuleError("A reason is required to change an enquiry status manually.")
      next.status = p.status
    }
    if (staff && typeof next.assigneeId === "string" && next.assigneeId !== enquiry.assigneeId) {
      const [assignee] = await tx.select({ id: s.user.id, banned: s.user.banned }).from(s.user).where(and(eq(s.user.id, next.assigneeId), eq(s.user.role, "employee")))
      if (!assignee || assignee.banned) throw new BusinessRuleError("Choose an Employee account for assignment.")
    }
    const changes = diff(enquiry as unknown as Record<string, unknown>, next)
    if (!Object.keys(changes).length) return { changed: false }
    const set = Object.fromEntries(Object.keys(changes).map((k) => [k, next[k]]))
    if (p.reason?.trim()) changes.reason = { from: null, to: p.reason.trim().slice(0, 500) }
    await tx.update(s.bdEnquiries).set({ ...set, updatedAt: new Date() }).where(eq(s.bdEnquiries.id, enquiry.id))
    await tx.insert(s.bdEnquiryHistory).values({ organisationId: getCurrentOrgId()!, enquiryId: enquiry.id, changes, actorId: me.id })
    await audit(tx, me, "enquiry.update", "bd_enquiry", enquiry.id, { changes })
    return { changed: true }
  })
}

const workUpdateInput = z.object({ workOrderId: z.uuid(), assigneeId: z.string().max(64).optional(), startDate: z.union([z.literal(""), isoDate]).optional(), expectedEndDate: z.union([z.literal(""), isoDate]).optional(), description: z.string().max(4000).optional() })
async function _updateWorkOrder(input: z.input<typeof workUpdateInput>) {
  const me = await manage()
  const p = workUpdateInput.parse(input)
  if (p.startDate && p.expectedEndDate && p.expectedEndDate < p.startDate) throw new BusinessRuleError("Expected end date cannot be before the start date.")
  const db = getUserDb()
  return db.transaction(async (tx) => {
    const [order] = await tx.select().from(s.bdWorkOrders).where(eq(s.bdWorkOrders.id, p.workOrderId)).for("update")
    if (!order) throw new BusinessRuleError("Work order not found.")
    const next = { assigneeId: opt(p.assigneeId, (v) => clean(v, 64)), startDate: opt(p.startDate, (v) => v || null), expectedEndDate: opt(p.expectedEndDate, (v) => v || null), description: opt(p.description, (v) => clean(v)) }
    const start = next.startDate === undefined ? order.startDate : next.startDate, end = next.expectedEndDate === undefined ? order.expectedEndDate : next.expectedEndDate
    if (start && end && end < start) throw new BusinessRuleError("Expected end date cannot be before the start date.")
    if (next.assigneeId && next.assigneeId !== order.assigneeId) {
      const [assignee] = await tx.select({ id: s.user.id, banned: s.user.banned }).from(s.user).where(and(eq(s.user.id, next.assigneeId), eq(s.user.role, "employee")))
      if (!assignee || assignee.banned) throw new BusinessRuleError("Choose an Employee account for assignment.")
    }
    const changes = diff(order as unknown as Record<string, unknown>, next)
    if (!Object.keys(changes).length) return { changed: false }
    const set = Object.fromEntries(Object.keys(changes).map((k) => [k, next[k as keyof typeof next]]))
    await tx.update(s.bdWorkOrders).set({ ...set, updatedAt: new Date() }).where(eq(s.bdWorkOrders.id, order.id))
    await tx.insert(s.bdWorkHistory).values({ organisationId: getCurrentOrgId()!, workOrderId: order.id, fromStatus: order.status, toStatus: order.status, note: `Updated: ${Object.keys(changes).join(", ")}`, actorId: me.id })
    await audit(tx, me, "work.update", "bd_work_order", order.id, { changes })
    return { changed: true }
  })
}

async function _addWorkNote(workOrderId: string, note: string) {
  const me = await requirePermission("bd:assigned:write")
  workOrderId = z.uuid().parse(workOrderId); note = z.string().trim().min(1, "Write a progress note.").max(2000).parse(note)
  const db = getUserDb()
  return db.transaction(async (tx) => {
    const [order] = await tx.select().from(s.bdWorkOrders).where(eq(s.bdWorkOrders.id, workOrderId)).for("update")
    if (!order) throw new BusinessRuleError("Work order not found.")
    if (me.role === "employee" && order.assigneeId !== me.id) throw new PermissionError()
    const [row] = await tx.insert(s.bdWorkHistory).values({ organisationId: getCurrentOrgId()!, workOrderId, fromStatus: order.status, toStatus: order.status, note, actorId: me.id }).returning()
    await tx.update(s.bdWorkOrders).set({ updatedAt: new Date() }).where(eq(s.bdWorkOrders.id, workOrderId))
    await audit(tx, me, "work.note", "bd_work_order", workOrderId, { historyId: row.id })
    return row
  })
}

const allocateInput = z.object({ paymentId: z.uuid(), allocations: z.array(z.object({ invoiceId: z.uuid(), amount: z.string().min(1).max(32) })).min(1).max(20) })
/** Applies an existing (unapplied or partly applied) payment to invoices. Append-only: adds allocation rows. */
async function _allocatePayment(input: z.input<typeof allocateInput>) {
  const me = await finance()
  const p = allocateInput.parse(input)
  const allocations = p.allocations.map((a) => ({ invoiceId: a.invoiceId, amountMinor: parseMinorAmount(a.amount) }))
  const db = getUserDb()
  return db.transaction(async (tx) => {
    const [payment] = await tx.select().from(s.bdPayments).where(eq(s.bdPayments.id, p.paymentId)).for("update")
    if (!payment || payment.reversesPaymentId) throw new BusinessRuleError("Payment not found.")
    const [reversed] = await tx.select({ id: s.bdPayments.id }).from(s.bdPayments).where(eq(s.bdPayments.reversesPaymentId, payment.id))
    if (reversed) throw new BusinessRuleError("A reversed payment cannot be allocated.")
    for (const allocation of allocations) {
      const [invoice] = await tx.select().from(s.bdInvoices).where(eq(s.bdInvoices.id, allocation.invoiceId)).for("update")
      if (!invoice || invoice.companyId !== payment.companyId || invoice.currency !== payment.currency) throw new BusinessRuleError("Each allocation must match the payment's company and currency.")
      const [paymentNet, invoiceNet] = await Promise.all([netAllocated(tx, "payment", payment.id), netAllocated(tx, "invoice", invoice.id)])
      validateAllocation(allocation.amountMinor, payment.amountMinor - paymentNet, invoice.amountMinor - invoiceNet)
      await tx.insert(s.bdPaymentAllocations).values({ organisationId: getCurrentOrgId()!, paymentId: payment.id, invoiceId: invoice.id, amountMinor: allocation.amountMinor, allocatedAt: new Date(), createdBy: me.id })
    }
    await audit(tx, me, "payment.allocate", "bd_payment", payment.id, { allocations: allocations.map((a) => ({ ...a })) })
    return true
  })
}

export function paymentStatus(amountMinor: number, allocatedMinor: number, reversed: boolean) {
  if (reversed) return "Reversed"
  if (allocatedMinor <= 0) return "Unapplied"
  return allocatedMinor >= amountMinor ? "Applied" : "Partially applied"
}

async function _paymentRegister(opts: { page?: number; companyId?: string; all?: boolean; cursor?: string | null } = {}) {
  const me = await requirePermission("bd:view")
  if (me.role === "employee") return { rows: [], total: 0, page: 1, pageSize: PAGE_SIZE, nextCursor: null, prevCursor: null, hasNext: false, hasPrev: false }
  const db = getUserDb()
  const { dir: rawDir, cursor: rawCur } = parseDirCursor(opts.cursor)
  const dir = opts.all ? "next" as const : rawDir, cur = opts.all ? null : rawCur
  const size = PAGE_SIZE
  const keyset = keysetPredicate(s.bdPayments.paymentDate, s.bdPayments.id, cur, dir, true, "date")
  const where = and(sql`${s.bdPayments.reversesPaymentId} is null`, opts.companyId ? eq(s.bdPayments.companyId, z.uuid().parse(opts.companyId)) : undefined)
  const [[{ total }], fetched] = await Promise.all([
    db.select({ total: count() }).from(s.bdPayments).where(where),
    db.select({ payment: s.bdPayments, company: s.bdCompanies }).from(s.bdPayments).innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdPayments.companyId)).where(and(where, keyset)).orderBy(queryDescending(true, dir) ? desc(s.bdPayments.paymentDate) : asc(s.bdPayments.paymentDate), queryDescending(true, dir) ? desc(s.bdPayments.id) : asc(s.bdPayments.id)).limit(opts.all ? EXPORT_LIMIT : size + 1),
  ])
  const pg = finishKeysetPage(fetched, opts.all ? Number.MAX_SAFE_INTEGER : size, dir, !!cur, (r) => r.payment.paymentDate, (r) => r.payment.id)
  const rows = pg.rows
  const ids = rows.map((x) => x.payment.id)
  const allocations = ids.length ? await db.select({ allocation: s.bdPaymentAllocations, invoiceNumber: s.bdInvoices.invoiceNumber }).from(s.bdPaymentAllocations).innerJoin(s.bdInvoices, eq(s.bdInvoices.id, s.bdPaymentAllocations.invoiceId)).where(inArray(s.bdPaymentAllocations.paymentId, ids)) : []
  const reversals = ids.length ? await db.select().from(s.bdPayments).where(inArray(s.bdPayments.reversesPaymentId, ids)) : []
  return {
    rows: rows.map((x) => {
      const mine = allocations.filter((a) => a.allocation.paymentId === x.payment.id)
      const allocatedMinor = mine.reduce((sum, a) => sum + (a.allocation.reversesAllocationId ? -a.allocation.amountMinor : a.allocation.amountMinor), 0)
      const reversal = reversals.find((r) => r.reversesPaymentId === x.payment.id) ?? null
      return { ...x, allocations: mine, allocatedMinor, unallocatedMinor: reversal ? 0 : Math.max(x.payment.amountMinor - allocatedMinor, 0), reversal, status: paymentStatus(x.payment.amountMinor, allocatedMinor, Boolean(reversal)) }
    }),
    ...{ nextCursor: pg.nextCursor, prevCursor: pg.prevCursor, hasNext: pg.hasNext, hasPrev: pg.hasPrev },
    total: Number(total), page: 1, pageSize: size,
  }
}

async function _invoiceDetail(invoiceId: string) {
  const me = await requirePermission("bd:view")
  invoiceId = z.uuid().parse(invoiceId)
  const db = getUserDb()
  const [row] = await db.select({ invoice: s.bdInvoices, company: s.bdCompanies, work: s.bdWorkOrders }).from(s.bdInvoices).innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdInvoices.companyId)).innerJoin(s.bdWorkOrders, eq(s.bdWorkOrders.id, s.bdInvoices.workOrderId)).where(eq(s.bdInvoices.id, invoiceId))
  if (!row) return null
  if (me.role === "employee" && row.work.assigneeId !== me.id) throw new PermissionError()
  const allocations = await db.select({ allocation: s.bdPaymentAllocations, payment: s.bdPayments }).from(s.bdPaymentAllocations).innerJoin(s.bdPayments, eq(s.bdPayments.id, s.bdPaymentAllocations.paymentId)).where(eq(s.bdPaymentAllocations.invoiceId, invoiceId)).orderBy(asc(s.bdPaymentAllocations.createdAt))
  const allocatedMinor = allocations.reduce((sum, x) => sum + (x.allocation.reversesAllocationId ? -x.allocation.amountMinor : x.allocation.amountMinor), 0)
  const outstandingMinor = Math.max(row.invoice.amountMinor - allocatedMinor, 0)
  const todayDate = isoToday()
  const status = outstandingMinor === 0 ? "Paid" : allocatedMinor > 0 ? "Partially paid" : row.invoice.dueDate && row.invoice.dueDate < todayDate ? "Overdue" : "Outstanding"
  return { ...row, allocations, allocatedMinor, outstandingMinor, status }
}

/** Printable invoice (PDF): invoiceDetail's permission checks and balances, plus the quotation lines and issuer details. */
async function _invoiceDocument(invoiceId: string) {
  const detail = await _invoiceDetail(invoiceId)
  if (!detail) return null
  const db = getUserDb()
  const [quote] = await db.select().from(s.bdQuotations).where(eq(s.bdQuotations.id, detail.work.quotationId))
  const items = quote ? await db.select().from(s.bdQuotationItems).where(eq(s.bdQuotationItems.quotationId, quote.id)).orderBy(asc(s.bdQuotationItems.lineNo)) : []
  const settings = await getSettings(db)
  return buildInvoiceDocument({ ...detail, quote: quote ?? null, items, issuer: { ...settings.invoiceIssuer, logo: settings.invoiceIssuer.logo || builtInInvoiceLogo() } })
}

async function _quotationDetail(quotationId: string) {
  const me = await requirePermission("bd:view")
  quotationId = z.uuid().parse(quotationId)
  const db = getUserDb()
  const [row] = await db.select({ quote: s.bdQuotations, company: s.bdCompanies, enquiry: s.bdEnquiries }).from(s.bdQuotations).innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdQuotations.companyId)).innerJoin(s.bdEnquiries, eq(s.bdEnquiries.id, s.bdQuotations.enquiryId)).where(eq(s.bdQuotations.id, quotationId))
  if (!row) return null
  if (me.role === "employee" && row.enquiry.assigneeId !== me.id) throw new PermissionError()
  const items = await db.select().from(s.bdQuotationItems).where(eq(s.bdQuotationItems.quotationId, quotationId)).orderBy(asc(s.bdQuotationItems.lineNo))
  const history = await db.select({ h: s.bdQuotationHistory, actor: s.user.name }).from(s.bdQuotationHistory).leftJoin(s.user, eq(s.user.id, s.bdQuotationHistory.actorId)).where(eq(s.bdQuotationHistory.quotationId, quotationId)).orderBy(asc(s.bdQuotationHistory.changedAt))
  const [work] = await db.select().from(s.bdWorkOrders).where(eq(s.bdWorkOrders.quotationId, quotationId))
  return { ...row, items, history, work: work ?? null }
}

async function _companyHistory(companyId: string, cursor?: string | null) {
  await requirePermission("bd:view")
  const { dir, cursor: cur } = parseDirCursor(cursor)
  const t = s.bdCompanyHistory, size = HISTORY_PAGE_SIZE, back = queryDescending(true, dir)
  const rows = await getUserDb().select({ h: t, actor: s.user.name, ck: sql<string>`${t.changedAt}::text` }).from(t).leftJoin(s.user, eq(s.user.id, t.actorId))
    .where(and(eq(t.companyId, z.uuid().parse(companyId)), keysetPredicate(t.changedAt, t.id, cur, dir, true, "timestamptz")))
    .orderBy(back ? desc(t.changedAt) : asc(t.changedAt), back ? desc(t.id) : asc(t.id)).limit(size + 1)
  return finishKeysetPage(rows, size, dir, !!cur, (r) => r.ck, (r) => r.h.id)
}

async function _enquiryHistory(enquiryId: string, cursor?: string | null) {
  await requirePermission("bd:view")
  const { dir, cursor: cur } = parseDirCursor(cursor)
  const t = s.bdEnquiryHistory, size = HISTORY_PAGE_SIZE, back = queryDescending(true, dir)
  const rows = await getUserDb().select({ h: t, actor: s.user.name, ck: sql<string>`${t.changedAt}::text` }).from(t).leftJoin(s.user, eq(s.user.id, t.actorId))
    .where(and(eq(t.enquiryId, z.uuid().parse(enquiryId)), keysetPredicate(t.changedAt, t.id, cur, dir, true, "timestamptz")))
    .orderBy(back ? desc(t.changedAt) : asc(t.changedAt), back ? desc(t.id) : asc(t.id)).limit(size + 1)
  return finishKeysetPage(rows, size, dir, !!cur, (r) => r.ck, (r) => r.h.id)
}

async function _workHistory(workOrderId: string, cursor?: string | null) {
  await requirePermission("bd:view")
  const { dir, cursor: cur } = parseDirCursor(cursor)
  const t = s.bdWorkHistory, size = HISTORY_PAGE_SIZE, back = queryDescending(true, dir)
  const rows = await getUserDb().select({ h: t, actor: s.user.name, ck: sql<string>`${t.changedAt}::text` }).from(t).leftJoin(s.user, eq(s.user.id, t.actorId))
    .where(and(eq(t.workOrderId, z.uuid().parse(workOrderId)), keysetPredicate(t.changedAt, t.id, cur, dir, true, "timestamptz")))
    .orderBy(back ? desc(t.changedAt) : asc(t.changedAt), back ? desc(t.id) : asc(t.id)).limit(size + 1)
  return finishKeysetPage(rows, size, dir, !!cur, (r) => r.ck, (r) => r.h.id)
}

/** Active, non-banned Employee accounts (the only valid assignees). */
async function _assignableEmployees() {
  await requirePermission("bd:view")
  return getUserDb().select({ id: s.user.id, name: s.user.name }).from(s.user).where(and(eq(s.user.role, "employee"), sql`coalesce(${s.user.banned}, false) = false`, notLike(s.user.email, PREVIEW_EMAIL_LIKE))).orderBy(asc(s.user.name))
}

async function _companyPage(opts: { search?: string; page?: number; cursor?: string | null } = {}) {
  const me = await requirePermission("bd:view")
  const { dir, cursor: cur } = parseDirCursor(opts.cursor)
  const db = getUserDb(), q = opts.search?.trim() ?? ""
  const where = and(
    q ? or(sql`${s.bdCompanies.name} ilike ${like(q)}`, sql`${s.bdCompanies.phone} ilike ${like(q)}`, sql`${s.bdCompanies.email} ilike ${like(q)}`, sql`${s.bdCompanies.contact} ilike ${like(q)}`, sql`${s.bdCompanies.industry} ilike ${like(q)}`) : undefined,
    me.role === "employee" ? sql`exists (select 1 from bd_enquiries e where e.company_id = ${s.bdCompanies.id} and e.assignee_id = ${me.id})` : undefined,
  )
  const [{ total }] = await db.select({ total: count() }).from(s.bdCompanies).where(where)
  const size = PAGE_SIZE
  const keyset = keysetPredicate(s.bdCompanies.name, s.bdCompanies.id, cur, dir, false, "text")
  const rows = await db.select({ company: s.bdCompanies, enquiries: sql<number>`(select count(*)::int from bd_enquiries e where e.company_id = ${s.bdCompanies.id})` }).from(s.bdCompanies).where(and(where, keyset)).orderBy(queryDescending(false, dir) ? desc(s.bdCompanies.name) : asc(s.bdCompanies.name), queryDescending(false, dir) ? desc(s.bdCompanies.id) : asc(s.bdCompanies.id)).limit(size + 1)
  return { ...finishKeysetPage(rows, size, dir, !!cur, (r) => r.company.name, (r) => r.company.id), total: Number(total), page: 1 }
}

async function _enquiryPage(opts: { search?: string; status?: string; assigneeId?: string; page?: number; cursor?: string | null } = {}) {
  const me = await requirePermission("bd:view")
  const { dir, cursor: cur } = parseDirCursor(opts.cursor)
  const db = getUserDb(), q = opts.search?.trim() ?? ""
  const where = and(
    q ? or(sql`${s.bdCompanies.name} ilike ${like(q)}`, sql`${s.bdEnquiries.description} ilike ${like(q)}`, sql`${s.bdEnquiries.status} ilike ${like(q)}`, sql`${s.bdEnquiries.contact} ilike ${like(q)}`) : undefined,
    opts.status ? eq(s.bdEnquiries.status, opts.status) : undefined,
    opts.assigneeId === "none" ? sql`${s.bdEnquiries.assigneeId} is null` : opts.assigneeId ? eq(s.bdEnquiries.assigneeId, opts.assigneeId) : undefined,
    me.role === "employee" ? eq(s.bdEnquiries.assigneeId, me.id) : undefined,
  )
  const [{ total }] = await db.select({ total: count() }).from(s.bdEnquiries).innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdEnquiries.companyId)).where(where)
  const size = PAGE_SIZE
  const keyset = keysetPredicate(s.bdEnquiries.enquiryDate, s.bdEnquiries.id, cur, dir, true, "date")
  const rows = await db.select({ enquiry: s.bdEnquiries, company: s.bdCompanies, service: s.bdServiceTypes, source: s.bdLeadSources, assignee: s.user.name })
    .from(s.bdEnquiries).innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdEnquiries.companyId))
    .leftJoin(s.bdServiceTypes, eq(s.bdServiceTypes.id, s.bdEnquiries.serviceTypeId))
    .leftJoin(s.bdLeadSources, eq(s.bdLeadSources.id, s.bdEnquiries.leadSourceId))
    .leftJoin(s.user, eq(s.user.id, s.bdEnquiries.assigneeId))
    .where(and(where, keyset)).orderBy(queryDescending(true, dir) ? desc(s.bdEnquiries.enquiryDate) : asc(s.bdEnquiries.enquiryDate), queryDescending(true, dir) ? desc(s.bdEnquiries.id) : asc(s.bdEnquiries.id)).limit(size + 1)
  return { ...finishKeysetPage(rows, size, dir, !!cur, (r) => r.enquiry.enquiryDate, (r) => r.enquiry.id), total: Number(total), page: 1 }
}

export function addDays(isoDay: string, days: number) {
  const d = new Date(`${isoDay}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/**
 * The Business Development part of the notification bell: quotation decisions and payments from the last `days` days,
 * plus how many follow-up tasks are due today / overdue and how many invoices are overdue. Scoped exactly like the
 * lists: employees only see their own enquiries; payments and invoices need bd:finance. Small, bounded queries.
 */
async function _notificationFeed(days = 7) {
  const me = await requirePermission("bd:view")
  const db = getUserDb(), todayDate = isoToday()
  const since = new Date(Date.now() - days * 86_400_000)
  const mine = me.role === "employee" ? eq(s.bdEnquiries.assigneeId, me.id) : undefined
  const quotes = await db
    .select({ id: s.bdQuotations.id, number: s.bdQuotations.quoteNumber, status: s.bdQuotations.status, amountMinor: s.bdQuotations.amountMinor, currency: s.bdQuotations.currency, at: s.bdQuotations.updatedAt, company: s.bdCompanies.name })
    .from(s.bdQuotations)
    .innerJoin(s.bdEnquiries, eq(s.bdEnquiries.id, s.bdQuotations.enquiryId))
    .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdQuotations.companyId))
    .where(and(inArray(s.bdQuotations.status, ["Accepted", "Rejected"]), gte(s.bdQuotations.updatedAt, since), mine))
    .orderBy(desc(s.bdQuotations.updatedAt))
    .limit(10)
  const tasks = (range: SQL | undefined) =>
    db.select({ n: count() }).from(s.bdFollowUpTasks).innerJoin(s.bdEnquiries, eq(s.bdEnquiries.id, s.bdFollowUpTasks.enquiryId)).where(and(eq(s.bdFollowUpTasks.status, "Pending"), range, mine))
  const [due] = await tasks(eq(s.bdFollowUpTasks.scheduledDate, todayDate))
  const [overdue] = await tasks(lt(s.bdFollowUpTasks.scheduledDate, todayDate))
  if (!can(me.role, "bd:finance")) return { today: todayDate, quotes, payments: [], tasksDue: Number(due?.n ?? 0), tasksOverdue: Number(overdue?.n ?? 0), invoicesOverdue: 0 }
  // Someone else's payments only: your own entry is not news to you. Reversals are not "received".
  const payments = await db
    .select({ id: s.bdPayments.id, amountMinor: s.bdPayments.amountMinor, currency: s.bdPayments.currency, at: s.bdPayments.createdAt, company: s.bdCompanies.name })
    .from(s.bdPayments)
    .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdPayments.companyId))
    .where(and(gte(s.bdPayments.createdAt, since), isNull(s.bdPayments.reversesPaymentId), or(isNull(s.bdPayments.recordedBy), ne(s.bdPayments.recordedBy, me.id))))
    .orderBy(desc(s.bdPayments.createdAt))
    .limit(10)
  // Overdue = past its due date with something still unpaid (allocations minus reversed allocations).
  const allocated = sql`coalesce((select sum(case when a.reverses_allocation_id is null then a.amount_minor else -a.amount_minor end) from bd_payment_allocations a where a.invoice_id = ${s.bdInvoices.id}), 0)`
  const [late] = await db.select({ n: count() }).from(s.bdInvoices).where(and(lt(s.bdInvoices.dueDate, todayDate), sql`${s.bdInvoices.amountMinor} > ${allocated}`))
  return { today: todayDate, quotes, payments, tasksDue: Number(due?.n ?? 0), tasksOverdue: Number(overdue?.n ?? 0), invoicesOverdue: Number(late?.n ?? 0) }
}

/** Pending follow-up tasks: due today, overdue (before today) or upcoming (next 7 days). Keyset-paged on (scheduled date, id). */
async function _followUpQueue(kind: "due" | "overdue" | "upcoming", cursor?: string | null) {
  const me = await requirePermission("bd:view")
  const { dir, cursor: cur } = parseDirCursor(cursor)
  const db = getUserDb(), todayDate = isoToday()
  const range = kind === "due" ? eq(s.bdFollowUpTasks.scheduledDate, todayDate) : kind === "overdue" ? lt(s.bdFollowUpTasks.scheduledDate, todayDate) : and(gt(s.bdFollowUpTasks.scheduledDate, todayDate), lte(s.bdFollowUpTasks.scheduledDate, addDays(todayDate, 7)))
  const where = and(eq(s.bdFollowUpTasks.status, "Pending"), range, me.role === "employee" ? eq(s.bdEnquiries.assigneeId, me.id) : undefined)
  const size = PAGE_SIZE
  const keyset = keysetPredicate(s.bdFollowUpTasks.scheduledDate, s.bdFollowUpTasks.id, cur, dir, false, "date")
  const back = queryDescending(false, dir)
  const rows = await db.select({ task: s.bdFollowUpTasks, enquiry: s.bdEnquiries, company: s.bdCompanies, assignee: s.user.name }).from(s.bdFollowUpTasks)
    .innerJoin(s.bdEnquiries, eq(s.bdEnquiries.id, s.bdFollowUpTasks.enquiryId)).innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdEnquiries.companyId)).leftJoin(s.user, eq(s.user.id, s.bdEnquiries.assigneeId))
    .where(and(where, keyset))
    .orderBy(back ? desc(s.bdFollowUpTasks.scheduledDate) : asc(s.bdFollowUpTasks.scheduledDate), back ? desc(s.bdFollowUpTasks.id) : asc(s.bdFollowUpTasks.id)).limit(size + 1)
  return finishKeysetPage(rows, size, dir, !!cur, (r) => r.task.scheduledDate, (r) => r.task.id)
}

async function _quotePage(opts: { status?: string; page?: number; cursor?: string | null } = {}) {
  const me = await requirePermission("bd:view")
  const { dir, cursor: cur } = parseDirCursor(opts.cursor)
  const db = getUserDb()
  const where = and(opts.status ? eq(s.bdQuotations.status, opts.status) : undefined, me.role === "employee" ? eq(s.bdEnquiries.assigneeId, me.id) : undefined)
  const [{ total }] = await db.select({ total: count() }).from(s.bdQuotations).innerJoin(s.bdEnquiries, eq(s.bdEnquiries.id, s.bdQuotations.enquiryId)).where(where)
  const size = PAGE_SIZE
  const keyset = keysetPredicate(s.bdQuotations.quoteDate, s.bdQuotations.id, cur, dir, true, "date")
  const rows = await db.select({ quote: s.bdQuotations, company: s.bdCompanies }).from(s.bdQuotations).innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdQuotations.companyId)).innerJoin(s.bdEnquiries, eq(s.bdEnquiries.id, s.bdQuotations.enquiryId)).where(and(where, keyset)).orderBy(queryDescending(true, dir) ? desc(s.bdQuotations.quoteDate) : asc(s.bdQuotations.quoteDate), queryDescending(true, dir) ? desc(s.bdQuotations.id) : asc(s.bdQuotations.id)).limit(size + 1)
  return { ...finishKeysetPage(rows, size, dir, !!cur, (r) => r.quote.quoteDate, (r) => r.quote.id), total: Number(total), page: 1 }
}

async function _workPage(opts: { status?: string; page?: number; cursor?: string | null } = {}) {
  const me = await requirePermission("bd:view")
  const { dir, cursor: cur } = parseDirCursor(opts.cursor)
  const db = getUserDb()
  const where = and(opts.status ? eq(s.bdWorkOrders.status, opts.status) : undefined, me.role === "employee" ? eq(s.bdWorkOrders.assigneeId, me.id) : undefined)
  const [{ total }] = await db.select({ total: count() }).from(s.bdWorkOrders).where(where)
  const size = PAGE_SIZE
  const keyset = keysetPredicate(s.bdWorkOrders.createdAt, s.bdWorkOrders.id, cur, dir, true, "timestamptz")
  const rows = await db.select({ work: s.bdWorkOrders, company: s.bdCompanies, assignee: s.user.name, ck: sql<string>`${s.bdWorkOrders.createdAt}::text` }).from(s.bdWorkOrders).innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdWorkOrders.companyId)).leftJoin(s.user, eq(s.user.id, s.bdWorkOrders.assigneeId)).where(and(where, keyset)).orderBy(queryDescending(true, dir) ? desc(s.bdWorkOrders.createdAt) : asc(s.bdWorkOrders.createdAt), queryDescending(true, dir) ? desc(s.bdWorkOrders.id) : asc(s.bdWorkOrders.id)).limit(size + 1)
  return { ...finishKeysetPage(rows, size, dir, !!cur, (r) => r.ck, (r) => r.work.id), total: Number(total), page: 1 }
}

/** Paged invoice register with balances as of today (status filter applies to the computed status). */
async function _invoicePage(opts: { status?: string; companyId?: string; page?: number; all?: boolean; cursor?: string | null } = {}) {
  const me = await requirePermission("bd:view")
  const { dir: rawDir, cursor: rawCur } = parseDirCursor(opts.cursor)
  const dir = opts.all ? "next" as const : rawDir, cur = opts.all ? null : rawCur
  const size = PAGE_SIZE
  const keyset = keysetPredicate(s.bdInvoices.invoiceDate, s.bdInvoices.id, cur, dir, true, "date")
  const db = getUserDb(), todayDate = isoToday()
  const net = sql<number>`coalesce((select sum(case when a.reverses_allocation_id is null then a.amount_minor else -a.amount_minor end) from bd_payment_allocations a join bd_payments p on p.id = a.payment_id where a.invoice_id = ${s.bdInvoices.id} and p.payment_date <= ${todayDate}), 0)::bigint`
  const statusSql = sql<string>`case when ${s.bdInvoices.amountMinor} - ${net} <= 0 then 'Paid' when ${net} > 0 then 'Partially paid' when ${s.bdInvoices.dueDate} < ${todayDate} then 'Overdue' else 'Outstanding' end`
  const where = and(
    opts.companyId ? eq(s.bdInvoices.companyId, z.uuid().parse(opts.companyId)) : undefined,
    me.role === "employee" ? eq(s.bdWorkOrders.assigneeId, me.id) : undefined,
    opts.status === "Unpaid" ? sql`${s.bdInvoices.amountMinor} - ${net} > 0` : opts.status ? sql`${statusSql} = ${opts.status}` : undefined,
  )
  const [{ total }] = await db.select({ total: count() }).from(s.bdInvoices).innerJoin(s.bdWorkOrders, eq(s.bdWorkOrders.id, s.bdInvoices.workOrderId)).where(where)
  const rows = await db.select({ invoice: s.bdInvoices, company: s.bdCompanies, work: s.bdWorkOrders, allocatedMinor: net, status: statusSql }).from(s.bdInvoices).innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdInvoices.companyId)).innerJoin(s.bdWorkOrders, eq(s.bdWorkOrders.id, s.bdInvoices.workOrderId)).where(and(where, keyset)).orderBy(queryDescending(true, dir) ? desc(s.bdInvoices.invoiceDate) : asc(s.bdInvoices.invoiceDate), queryDescending(true, dir) ? desc(s.bdInvoices.id) : asc(s.bdInvoices.id)).limit(opts.all ? EXPORT_LIMIT : size + 1)
  const pg = finishKeysetPage(rows, opts.all ? Number.MAX_SAFE_INTEGER : size, dir, !!cur, (r) => r.invoice.invoiceDate, (r) => r.invoice.id)
  return { ...pg, rows: pg.rows.map((r) => ({ ...r, allocatedMinor: Number(r.allocatedMinor), outstandingMinor: Math.max(r.invoice.amountMinor - Number(r.allocatedMinor), 0) })), total: Number(total), page: 1, pageSize: size }
}

/** Load each company's latest unpaid invoices in one verified query for the payment allocation forms. */
async function _unpaidInvoicesByCompany(companyIds: string[]) {
  const me = await requirePermission("bd:view")
  const ids = [...new Set(companyIds.map((id) => z.uuid().parse(id)))]
  if (!ids.length) return {} as Record<string, { invoice: typeof s.bdInvoices.$inferSelect; allocatedMinor: number; status: string; outstandingMinor: number }[]>
  const db = getUserDb(), todayDate = isoToday()
  const net = sql<number>`coalesce((select sum(case when a.reverses_allocation_id is null then a.amount_minor else -a.amount_minor end) from bd_payment_allocations a join bd_payments p on p.id = a.payment_id where a.invoice_id = ${s.bdInvoices.id} and p.payment_date <= ${todayDate}), 0)::bigint`
  const statusSql = sql<string>`case when ${s.bdInvoices.amountMinor} - ${net} <= 0 then 'Paid' when ${net} > 0 then 'Partially paid' when ${s.bdInvoices.dueDate} < ${todayDate} then 'Overdue' else 'Outstanding' end`
  const ranked = db.select({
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
    rowNumber: sql<number>`row_number() over (partition by ${s.bdInvoices.companyId} order by ${s.bdInvoices.invoiceDate} desc, ${s.bdInvoices.createdAt} desc)`.as("row_number"),
  }).from(s.bdInvoices)
    .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdInvoices.companyId))
    .innerJoin(s.bdWorkOrders, eq(s.bdWorkOrders.id, s.bdInvoices.workOrderId))
    .where(and(
      inArray(s.bdInvoices.companyId, ids),
      me.role === "employee" ? eq(s.bdWorkOrders.assigneeId, me.id) : undefined,
      sql`${s.bdInvoices.amountMinor} - ${net} > 0`,
    )).as("ranked_unpaid_invoices")
  const rows = await db.select()
    .from(ranked)
    .where(lte(ranked.rowNumber, PAGE_SIZE))
    .orderBy(desc(ranked.invoiceDate), desc(ranked.createdAt))
  const result: Record<string, { invoice: typeof s.bdInvoices.$inferSelect; allocatedMinor: number; status: string; outstandingMinor: number }[]> = {}
  for (const row of rows) {
    const invoice: typeof s.bdInvoices.$inferSelect = {
      id: row.invoiceId, organisationId: row.organisationId, invoiceNumber: row.invoiceNumber, companyId: row.companyId, workOrderId: row.workOrderId,
      invoiceDate: row.invoiceDate, dueDate: row.dueDate, amountMinor: row.amountMinor, currency: row.currency,
      status: row.invoiceStatus, createdBy: row.createdBy, createdAt: row.createdAt,
    }
    const allocatedMinor = Number(row.allocatedMinor)
    const item = { invoice, allocatedMinor, status: row.computedStatus, outstandingMinor: Math.max(invoice.amountMinor - allocatedMinor, 0) }
    ;(result[invoice.companyId] ??= []).push(item)
  }
  return result
}

/* ---- Keyset ("cursor") pagination. Stable unique sort; org/RLS scope re-applied; invalid cursor -> first page. ---- */
const likePat = (q: string) => `%${q.trim().replace(/[\%_]/g, "\\$&")}%`

async function _listCompaniesCursor(search = "", cursorRaw?: string | null, pageSize = 50) {
  const me = await requirePermission("bd:view")
  const db = getUserDb()
  const q = search.trim()
  const filter = q ? or(sql`${s.bdCompanies.name} ilike ${likePat(q)}`, sql`${s.bdCompanies.phone} ilike ${likePat(q)}`, sql`${s.bdCompanies.email} ilike ${likePat(q)}`) : undefined
  const scope = me.role === "employee" ? sql`exists (select 1 from bd_enquiries e where e.company_id = ${s.bdCompanies.id} and e.assignee_id = ${me.id})` : undefined
  const cur = decodeCursor(cursorRaw ?? null)
  // orderBy asc name, asc id; keyset: (name,id) > (k,id)
  const keyset = cur ? or(gt(s.bdCompanies.name, cur.k), and(eq(s.bdCompanies.name, cur.k), gt(s.bdCompanies.id, cur.id))) : undefined
  const size = clampPageSize(pageSize, 50, 100)
  const rows = await db.select().from(s.bdCompanies).where(and(filter, scope, keyset)).orderBy(asc(s.bdCompanies.name), asc(s.bdCompanies.id)).limit(size + 1)
  return splitCursorPage(rows, size, (r) => r.name, (r) => r.id)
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
  const rows = await db.select({ enquiry: s.bdEnquiries, company: s.bdCompanies, service: s.bdServiceTypes, source: s.bdLeadSources, assignee: s.user.name })
    .from(s.bdEnquiries).innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdEnquiries.companyId))
    .leftJoin(s.bdServiceTypes, eq(s.bdServiceTypes.id, s.bdEnquiries.serviceTypeId))
    .leftJoin(s.bdLeadSources, eq(s.bdLeadSources.id, s.bdEnquiries.leadSourceId))
    .leftJoin(s.user, eq(s.user.id, s.bdEnquiries.assigneeId))
    .where(and(
      me.role === "employee" ? eq(s.bdEnquiries.assigneeId, me.id) : undefined,
      pattern ? or(ilike(s.bdCompanies.name, pattern), ilike(s.bdEnquiries.description, pattern), ilike(s.bdEnquiries.status, pattern)) : undefined,
      keyset,
    ))
    .orderBy(desc(s.bdEnquiries.enquiryDate), desc(s.bdEnquiries.id)).limit(size + 1)
  return splitCursorPage(rows, size, (r) => r.enquiry.enquiryDate, (r) => r.enquiry.id)
}

async function _listInvoicesCursor(companyId: string | undefined, cursorRaw: string | null | undefined, pageSize = 50) {
  const me = await requirePermission("bd:view")
  const db = getUserDb()
  const cur = decodeCursor(cursorRaw ?? null)
  // orderBy desc invoiceDate, desc id; keyset: (invoiceDate,id) < (k,id)
  const keyset = cur ? or(lt(s.bdInvoices.invoiceDate, cur.k), and(eq(s.bdInvoices.invoiceDate, cur.k), lt(s.bdInvoices.id, cur.id))) : undefined
  const size = clampPageSize(pageSize, 50, 100)
  const rows = await db.select({ invoice: s.bdInvoices, company: s.bdCompanies, work: s.bdWorkOrders }).from(s.bdInvoices)
    .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdInvoices.companyId)).innerJoin(s.bdWorkOrders, eq(s.bdWorkOrders.id, s.bdInvoices.workOrderId))
    .where(and(
      companyId ? eq(s.bdInvoices.companyId, companyId) : undefined,
      me.role === "employee" ? eq(s.bdWorkOrders.assigneeId, me.id) : undefined,
      keyset,
    ))
    .orderBy(desc(s.bdInvoices.invoiceDate), desc(s.bdInvoices.id)).limit(size + 1)
  return splitCursorPage(rows, size, (r) => r.invoice.invoiceDate, (r) => r.invoice.id)
}

async function _listQuotesCursor(cursorRaw: string | null | undefined, pageSize = 50) {
  const me = await requirePermission("bd:view")
  const db = getUserDb()
  const cur = decodeCursor(cursorRaw ?? null)
  // orderBy desc quoteDate, desc id; keyset: (quoteDate,id) < (k,id)
  const keyset = cur ? or(lt(s.bdQuotations.quoteDate, cur.k), and(eq(s.bdQuotations.quoteDate, cur.k), lt(s.bdQuotations.id, cur.id))) : undefined
  const size = clampPageSize(pageSize, 50, 100)
  const assigned = me.role === "employee" ? db.select({ id: s.bdEnquiries.id }).from(s.bdEnquiries).where(eq(s.bdEnquiries.assigneeId, me.id)) : null
  const rows = await db.select({ quote: s.bdQuotations, company: s.bdCompanies }).from(s.bdQuotations).innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdQuotations.companyId))
    .where(and(assigned ? inArray(s.bdQuotations.enquiryId, assigned) : undefined, keyset))
    .orderBy(desc(s.bdQuotations.quoteDate), desc(s.bdQuotations.id)).limit(size + 1)
  return splitCursorPage(rows, size, (r) => r.quote.quoteDate, (r) => r.quote.id)
}

async function _listWorkCursor(cursorRaw: string | null | undefined, pageSize = 50) {
  const me = await requirePermission("bd:view")
  const db = getUserDb()
  const cur = decodeCursor(cursorRaw ?? null)
  // orderBy desc createdAt, desc id; keyset: (createdAt,id) < (k,id)
  const keyset = cur ? or(lt(s.bdWorkOrders.createdAt, new Date(cur.k)), and(eq(s.bdWorkOrders.createdAt, new Date(cur.k)), lt(s.bdWorkOrders.id, cur.id))) : undefined
  const size = clampPageSize(pageSize, 50, 100)
  const rows = await db.select({ work: s.bdWorkOrders, company: s.bdCompanies }).from(s.bdWorkOrders).innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdWorkOrders.companyId))
    .where(and(me.role === "employee" ? eq(s.bdWorkOrders.assigneeId, me.id) : undefined, keyset))
    .orderBy(desc(s.bdWorkOrders.createdAt), desc(s.bdWorkOrders.id)).limit(size + 1)
  return splitCursorPage(rows, size, (r) => stableKey(r.work.createdAt), (r) => r.work.id)
}

export const listCompaniesCursor = bdRead("listCompaniesCursor", _listCompaniesCursor)
export const listEnquiriesCursor = bdRead("listEnquiriesCursor", _listEnquiriesCursor)
export const listInvoicesCursor = bdRead("listInvoicesCursor", _listInvoicesCursor)
export const listQuotesCursor = bdRead("listQuotesCursor", _listQuotesCursor)
export const listWorkCursor = bdRead("listWorkCursor", _listWorkCursor)

export const listCompanies = bdRead("listCompanies", _listCompanies)
export const listEnquiries = bdRead("listEnquiries", _listEnquiries)
export const companyDetail = bdRead("companyDetail", _companyDetail)
export const enquiryDetail = bdRead("enquiryDetail", _enquiryDetail)
export const settingsRows = bdRead("settingsRows", _settingsRows)
export const createCompany = bd(_createCompany)
export const createEnquiry = bd(_createEnquiry)
export const addFollowUp = bd(_addFollowUp)
export const reopenEnquiry = bd(_reopenEnquiry)
export const createQuotation = bd(_createQuotation)
export const decideQuotation = bd(_decideQuotation)
export const updateWorkStatus = bd(_updateWorkStatus)
export const createInvoice = bd(_createInvoice)
export const updateInvoice = bd(_updateInvoice)
export const recordPayment = bd(_recordPayment)
export const reversePayment = bd(_reversePayment)
export const listInvoices = bdRead("listInvoices", _listInvoices)
export const workDetail = bdRead("workDetail", _workDetail)
export const invoiceBalance = bdRead("invoiceBalance", _invoiceBalance)
export const invoiceRegister = bdRead("invoiceRegister", _invoiceRegister)
export const unallocatedPayments = bdRead("unallocatedPayments", _unallocatedPayments)
export const listQuotes = bdRead("listQuotes", _listQuotes)
export const listWork = bdRead("listWork", _listWork)
export const dashboardData = bdRead("dashboardData", _dashboardData)
export const bdReport = bdRead("bdReport", _bdReport)
export const addSetting = bd(_addSetting)
export const bdLookups = bdRead("bdLookups", _bdLookups)
export const updateCompany = bd(_updateCompany)
export const findCompanyDuplicates = bd(_findCompanyDuplicates)
export const updateEnquiry = bd(_updateEnquiry)
export const updateWorkOrder = bd(_updateWorkOrder)
export const addWorkNote = bd(_addWorkNote)
export const allocatePayment = bd(_allocatePayment)
export const paymentRegister = bdRead("paymentRegister", _paymentRegister)
export const invoiceDetail = bdRead("invoiceDetail", _invoiceDetail)
export const quotationDetail = bdRead("quotationDetail", _quotationDetail)
export const invoiceDocument = bd(_invoiceDocument)
export const companyHistory = bdRead("companyHistory", _companyHistory)
export const enquiryHistory = bdRead("enquiryHistory", _enquiryHistory)
export const workHistory = bdRead("workHistory", _workHistory)
export const assignableEmployees = bdRead("assignableEmployees", _assignableEmployees)
export const companyPage = bdRead("companyPage", _companyPage)
export const enquiryPage = bdRead("enquiryPage", _enquiryPage)
export const followUpQueue = bdRead("followUpQueue", _followUpQueue)
export const notificationFeed = bd(_notificationFeed)
export const quotePage = bdRead("quotePage", _quotePage)
export const workPage = bdRead("workPage", _workPage)
export const invoicePage = bdRead("invoicePage", _invoicePage)
export const unpaidInvoicesByCompany = bdRead("unpaidInvoicesByCompany", _unpaidInvoicesByCompany)
