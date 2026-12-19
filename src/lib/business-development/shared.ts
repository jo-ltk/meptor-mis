/** Shared Business Development plumbing: verified-user/RLS wrapper, permissions, audit, input primitives and pagination constants. Domain modules import from here; service.ts is the public barrel. */
import "server-only"
import { eq, getTableName, isNull, sql, type AnyColumn, type InferSelectModel } from "drizzle-orm"
import type { PgColumn, PgTable } from "drizzle-orm/pg-core"
import type { Tx } from "@/db"
import { getCurrentOrgId, getUserDb } from "@/db/rls"
import { executeRows } from "@/db/schema-requirements"
import { withActiveOrganisationContext } from "@/lib/organisation-context"
import { z } from "zod"
import * as s from "@/db/schema"
import { isISODate, today } from "@/lib/dates"
import { AsyncLocalStorage } from "node:async_hooks"
import { can, type Permission } from "@/lib/permissions"
import {
  ModuleDisabledError,
  PermissionError,
  SessionEndedError,
  getCurrentUser,
  getRequestUser,
  requirePermission as requireSessionPermission,
  type CurrentUser,
} from "@/lib/session"
import { isModuleEnabledFor } from "@/lib/modules/access"
import { requestMemo } from "@/lib/request-memo"
import { BusinessRuleError } from "./rules"

export const isoToday = () => today("Asia/Kolkata")

export const currencyCode = (v: string) => {
  const value = v.trim().toUpperCase()
  if (!/^[A-Z]{3}$/.test(value)) throw new BusinessRuleError("Choose a valid ISO currency code.")
  return value
}

export const clean = (v: unknown, max = 4000) => (typeof v === "string" ? v.trim().slice(0, max) || null : null)

/** A real calendar date (YYYY-MM-DD): "2026-02-31" has the right shape but is not a date, and Postgres would refuse it with a raw error. */
export const isoDate = z.string().refine(isISODate, "Enter a valid date.")

export const phoneField = z
  .union([
    z.literal(""),
    z
      .string()
      .trim()
      .regex(/^[0-9+()\-\s.]{6,40}$/, "Enter a valid phone number (digits, spaces, +, ( ) and - only)."),
  ])
  .optional()

export const settingId = z.string().regex(/^\d*$/).optional()

export const audit = (
  tx: Tx,
  actor: { id: string; email: string },
  action: string,
  entity: string,
  entityId: string,
  details: Record<string, unknown>,
) =>
  tx.insert(s.auditLogs).values({
    organisationId: getCurrentOrgId()!,
    userId: actor.id,
    userEmail: actor.email,
    action: `bd.${action}`,
    entity,
    entityId,
    details,
  })

/**
 * Runs a Business Development operation inside a transaction carrying the verified user's RLS context (fail closed).
 * The user verified here is reused for the permission checks inside the operation, so no second session lookup runs
 * while the transaction holds its connection (that would deadlock single-connection PGlite and waste a pooled one).
 */
const verifiedUser = new AsyncLocalStorage<CurrentUser>()

export function bd<A extends unknown[], R>(fn: (...args: A) => Promise<R>) {
  return async (...args: A): Promise<R> => {
    const nested = verifiedUser.getStore() !== undefined
    const user = verifiedUser.getStore() ?? getRequestUser() ?? (await getCurrentUser())
    if (!user) throw new SessionEndedError() // API routes answer 401 (not 403) when the session is gone
    return verifiedUser.run(user, () =>
      withActiveOrganisationContext(user.id, user.activeOrganisationId, async () => {
        // Organisation module switch. Inside this wrapper requirePermission below only checks the role, so the switch is enforced once here, at entry.
        if (!nested && !(await isModuleEnabledFor(user, "business-development"))) throw new ModuleDisabledError("business-development")
        if (archiveSchema.getStore() !== undefined) return fn(...args)
        return archiveSchema.run(await probeArchiveSchema(), () => fn(...args))
      }),
    )
  }
}

/**
 * `bd()` for read-only operations used while rendering pages. A page is rendered in more than one pass per request; this loads the
 * data once per read-only request through request-memo.ts (keyed by the proxy's request id plus the cookie, never shared across
 * requests or users, and off for server actions and non-GET requests). Calls nested inside another operation, and arguments that
 * cannot be serialised, simply run as before. Only list functions here that change nothing.
 */
export function bdRead<A extends unknown[], R>(name: string, fn: (...args: A) => Promise<R>) {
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

export async function requirePermission(permission: Permission): Promise<CurrentUser> {
  const user = verifiedUser.getStore()
  if (!user) return requireSessionPermission(permission)
  if (!can(user.role, permission)) throw new PermissionError()
  return user
}

export async function manage() {
  return requirePermission("bd:manage")
}

export async function finance() {
  return requirePermission("bd:finance")
}

/** The last `n` calendar months ending with the month of `isoDate`, oldest first. */
export function lastMonths(isoDate: string, n: number) {
  const [y, m] = isoDate.split("-").map(Number)
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - (n - 1 - i), 1))
    return { key: d.toISOString().slice(0, 7), label: d.toLocaleString("en-IN", { month: "short", year: "2-digit", timeZone: "UTC" }) }
  })
}

export function localDate(date: Date) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(date)
}

export const PAGE_SIZE = 50

export const HISTORY_PAGE_SIZE = 25

export const EXPORT_LIMIT = 50_000

export const like = (search: string) => `%${search.trim().replace(/[\\%_]/g, "\\$&")}%`

export type Changes = Record<string, { from: unknown; to: unknown }>

export function diff(before: Record<string, unknown>, after: Record<string, unknown>): Changes {
  const out: Changes = {}
  for (const [k, v] of Object.entries(after))
    if (v !== undefined && (before[k] ?? null) !== (v ?? null)) out[k] = { from: before[k] ?? null, to: v ?? null }
  return out
}

/** Partial update helper: an omitted field (undefined) means "leave unchanged"; an empty string clears it. */
export const opt = <T>(v: string | undefined, f: (x: string) => T) => (v === undefined ? undefined : f(v))

export const phoneMatch = (phone: string) =>
  sql`regexp_replace(lower(coalesce(${s.bdCompanies.phone}, '')), '[\s()-]+', '', 'g') = ${phone}`

export function addDays(isoDay: string, days: number) {
  const d = new Date(`${isoDay}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/* ---- Keyset ("cursor") pagination. Stable unique sort; org/RLS scope re-applied; invalid cursor -> first page. ---- */
export const likePat = (q: string) => `%${q.trim().replace(/[\%_]/g, "\\$&")}%`

/* ---- Archive (migration 0056) -------------------------------------------------
 * Archived BD records (archived_at set) leave every list, total and report but keep
 * their rows, history and audit trail. The columns only exist after 0056, and code
 * can be deployed ahead of it, so:
 *  - every BD query selects the explicit column maps below, which omit archived_*,
 *    so plain reads/writes never reference a missing column;
 *  - bd() probes once per top-level operation whether 0056 is applied; archive
 *    filters (notArchived) apply only then (before 0056 nothing can be archived,
 *    so unfiltered results are already correct);
 *  - archiving itself refuses with a clear pending-migration message before 0056.
 */
const archiveSchema = new AsyncLocalStorage<boolean>()

async function probeArchiveSchema(): Promise<boolean> {
  // pg_catalog, not information_schema: the latter only shows columns the runtime role already
  // has a privilege on, so applied-but-ungranted 0056 columns would look unapplied.
  try {
    const rows = executeRows<{ n: number }>(
      await getUserDb().execute(sql`
        SELECT count(*)::int AS n
        FROM pg_class c
        JOIN pg_namespace ns ON ns.oid = c.relnamespace
        JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'archived_at' AND NOT a.attisdropped
        WHERE ns.nspname = 'public'
          AND c.relname IN ('bd_companies','bd_enquiries','bd_quotations','bd_work_orders','bd_invoices','bd_payments')`),
    )
    return Number(rows[0]?.n ?? 0) === 6
  } catch {
    return false
  }
}

/** True when migration 0056 (BD archive columns) is applied in this database. */
export const archiveSchemaReady = () => archiveSchema.getStore() === true

/** `archived_at IS NULL` once 0056 is applied; no filter before it (nothing can be archived yet). */
export const notArchived = (column: AnyColumn) => (archiveSchemaReady() ? isNull(column) : undefined)

/** Raw-SQL variant for correlated subqueries, e.g. notArchivedSql("e") -> `AND e.archived_at IS NULL`. */
export const notArchivedSql = (alias: string) => (archiveSchemaReady() ? sql` AND ${sql.identifier(alias)}.archived_at IS NULL` : sql``)

/** A BD row as BD queries return it: every column except the archive trio (see above). */
export type BdRow<T> = Omit<T, "archivedAt" | "archivedBy" | "archiveReason">
export type CompanyRow = BdRow<typeof s.bdCompanies.$inferSelect>
export type EnquiryRow = BdRow<typeof s.bdEnquiries.$inferSelect>
export type QuotationRow = BdRow<typeof s.bdQuotations.$inferSelect>
export type WorkOrderRow = BdRow<typeof s.bdWorkOrders.$inferSelect>
export type InvoiceRow = BdRow<typeof s.bdInvoices.$inferSelect>
export type PaymentRow = BdRow<typeof s.bdPayments.$inferSelect>

export const companyCols = {
  organisationId: s.bdCompanies.organisationId,
  id: s.bdCompanies.id,
  name: s.bdCompanies.name,
  industry: s.bdCompanies.industry,
  contact: s.bdCompanies.contact,
  phone: s.bdCompanies.phone,
  email: s.bdCompanies.email,
  address: s.bdCompanies.address,
  notes: s.bdCompanies.notes,
  createdBy: s.bdCompanies.createdBy,
  createdAt: s.bdCompanies.createdAt,
  updatedAt: s.bdCompanies.updatedAt,
}
export const enquiryCols = {
  organisationId: s.bdEnquiries.organisationId,
  id: s.bdEnquiries.id,
  companyId: s.bdEnquiries.companyId,
  contact: s.bdEnquiries.contact,
  phone: s.bdEnquiries.phone,
  email: s.bdEnquiries.email,
  enquiryDate: s.bdEnquiries.enquiryDate,
  leadSourceId: s.bdEnquiries.leadSourceId,
  serviceTypeId: s.bdEnquiries.serviceTypeId,
  description: s.bdEnquiries.description,
  assigneeId: s.bdEnquiries.assigneeId,
  priority: s.bdEnquiries.priority,
  status: s.bdEnquiries.status,
  notes: s.bdEnquiries.notes,
  createdBy: s.bdEnquiries.createdBy,
  createdAt: s.bdEnquiries.createdAt,
  updatedAt: s.bdEnquiries.updatedAt,
}
export const quotationCols = {
  organisationId: s.bdQuotations.organisationId,
  id: s.bdQuotations.id,
  quoteNumber: s.bdQuotations.quoteNumber,
  companyId: s.bdQuotations.companyId,
  enquiryId: s.bdQuotations.enquiryId,
  serviceTypeId: s.bdQuotations.serviceTypeId,
  quoteDate: s.bdQuotations.quoteDate,
  validUntil: s.bdQuotations.validUntil,
  description: s.bdQuotations.description,
  amountMinor: s.bdQuotations.amountMinor,
  subtotalMinor: s.bdQuotations.subtotalMinor,
  discountMinor: s.bdQuotations.discountMinor,
  taxMinor: s.bdQuotations.taxMinor,
  currency: s.bdQuotations.currency,
  status: s.bdQuotations.status,
  createdBy: s.bdQuotations.createdBy,
  createdAt: s.bdQuotations.createdAt,
  updatedAt: s.bdQuotations.updatedAt,
}
export const workOrderCols = {
  organisationId: s.bdWorkOrders.organisationId,
  id: s.bdWorkOrders.id,
  orderNumber: s.bdWorkOrders.orderNumber,
  companyId: s.bdWorkOrders.companyId,
  enquiryId: s.bdWorkOrders.enquiryId,
  quotationId: s.bdWorkOrders.quotationId,
  description: s.bdWorkOrders.description,
  agreedAmountMinor: s.bdWorkOrders.agreedAmountMinor,
  currency: s.bdWorkOrders.currency,
  startDate: s.bdWorkOrders.startDate,
  expectedEndDate: s.bdWorkOrders.expectedEndDate,
  actualEndDate: s.bdWorkOrders.actualEndDate,
  assigneeId: s.bdWorkOrders.assigneeId,
  status: s.bdWorkOrders.status,
  createdBy: s.bdWorkOrders.createdBy,
  createdAt: s.bdWorkOrders.createdAt,
  updatedAt: s.bdWorkOrders.updatedAt,
}
export const invoiceCols = {
  organisationId: s.bdInvoices.organisationId,
  id: s.bdInvoices.id,
  invoiceNumber: s.bdInvoices.invoiceNumber,
  companyId: s.bdInvoices.companyId,
  workOrderId: s.bdInvoices.workOrderId,
  invoiceDate: s.bdInvoices.invoiceDate,
  dueDate: s.bdInvoices.dueDate,
  amountMinor: s.bdInvoices.amountMinor,
  currency: s.bdInvoices.currency,
  status: s.bdInvoices.status,
  createdBy: s.bdInvoices.createdBy,
  createdAt: s.bdInvoices.createdAt,
}
export const paymentCols = {
  organisationId: s.bdPayments.organisationId,
  id: s.bdPayments.id,
  companyId: s.bdPayments.companyId,
  paymentDate: s.bdPayments.paymentDate,
  amountMinor: s.bdPayments.amountMinor,
  currency: s.bdPayments.currency,
  method: s.bdPayments.method,
  reference: s.bdPayments.reference,
  notes: s.bdPayments.notes,
  idempotencyKey: s.bdPayments.idempotencyKey,
  reversesPaymentId: s.bdPayments.reversesPaymentId,
  recordedBy: s.bdPayments.recordedBy,
  createdAt: s.bdPayments.createdAt,
}

export type BdArchiveKind = "company" | "enquiry" | "quotation" | "workOrder" | "invoice" | "payment"
export const BD_ARCHIVE_TABLE: Record<BdArchiveKind, string> = {
  company: "bd_companies",
  enquiry: "bd_enquiries",
  quotation: "bd_quotations",
  workOrder: "bd_work_orders",
  invoice: "bd_invoices",
  payment: "bd_payments",
}
export const BD_ARCHIVE_LABEL: Record<BdArchiveKind, string> = {
  company: "company",
  enquiry: "enquiry",
  quotation: "quotation",
  workOrder: "work order",
  invoice: "invoice",
  payment: "payment",
}

export type ArchiveInfo = { schemaReady: boolean; archivedAt: string | null; archiveReason: string | null }

/** Archive state of one record, for detail pages. Call only after the record's own permission check. */
export async function archiveInfo(kind: BdArchiveKind, id: string): Promise<ArchiveInfo> {
  if (!archiveSchemaReady()) return { schemaReady: false, archivedAt: null, archiveReason: null }
  const rows = executeRows<{ archived_at: Date | string | null; archive_reason: string | null }>(
    await getUserDb().execute(sql`SELECT archived_at, archive_reason FROM ${sql.identifier(BD_ARCHIVE_TABLE[kind])} WHERE id = ${id}`),
  )
  const at = rows[0]?.archived_at ?? null
  return {
    schemaReady: true,
    archivedAt: at ? new Date(at).toISOString() : null,
    archiveReason: rows[0]?.archive_reason ?? null,
  }
}

/** Mutations refuse archived records (and new children of archived parents). No-op before 0056 / when missing. */
export async function assertActive(kind: BdArchiveKind, id: string) {
  const info = await archiveInfo(kind, id)
  if (info.archivedAt)
    throw new BusinessRuleError(
      `This ${BD_ARCHIVE_LABEL[kind]} is archived, so it cannot be changed. Ask an administrator if it must be restored.`,
    )
}

/**
 * INSERT for the six archivable BD tables with an explicit column list. Drizzle's insert() names every
 * schema column (archived_* included, as DEFAULT), which fails before migration 0056 is applied; this
 * names only the values given, so creating records works on either side of the migration.
 */
export async function insertBdRow<TTable extends PgTable>(
  tx: Tx,
  table: TTable,
  cols: Record<string, PgColumn>,
  values: Record<string, unknown>,
): Promise<BdRow<InferSelectModel<TTable>>> {
  const entries = Object.entries(values).filter(([, v]) => v !== undefined)
  const names = entries.map(([k]) => sql.identifier(cols[k].name))
  const vals = entries.map(([, v]) => sql`${v}`)
  const rows = executeRows<{ id: string }>(
    await tx.execute(
      sql`INSERT INTO ${sql.identifier(getTableName(table))} (${sql.join(names, sql`, `)}) VALUES (${sql.join(vals, sql`, `)}) RETURNING id`,
    ),
  )
  const [row] = await tx
    .select(cols)
    .from(table as unknown as typeof s.bdCompanies)
    .where(eq((table as unknown as typeof s.bdCompanies).id, rows[0].id))
  return row as unknown as BdRow<InferSelectModel<TTable>>
}
