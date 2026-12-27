/** Business Development: dashboard, MIS report and notification feed. Public entry point remains ./service (barrel). */
import "server-only"
import { and, count, desc, eq, gte, inArray, isNull, lt, lte, ne, or, sql, type AnyColumn, type SQL } from "drizzle-orm"
import { serverEnv } from "@/config/server"
import { getCurrentOrgId, getUserDb } from "@/db/rls"
import * as s from "@/db/schema"
import { can } from "@/lib/permissions"
import { ENQUIRY_STATUSES, outstandingAsOf } from "./rules"
import { archiveSchemaReady, isoToday, bd, bdRead, requirePermission, lastMonths, localDate, notArchived, notArchivedSql } from "./shared"
import { bdMoneyExtras } from "./money-summary"
import { bdReceived, receivedIn } from "./received"
import type { Range } from "@/lib/dates"
import { safeErrorFacts } from "@/lib/db-errors"
import { lookupsOf, lookupsRead } from "./settings"
import { executeRows } from "@/db/schema-requirements"
import { together } from "@/db/together"
import { boardSql, unpaidRead, type Board } from "./flow"
import { TO_QUOTE } from "./next-step"

/*
 * BD dashboard aggregate cache, same pattern as the reporting engine history cache (src/lib/reporting/load.ts):
 * the computed dashboard (counts, finance, chart series) is kept per caller scope and reused only while a cheap
 * fingerprint of every BD table it reads is unchanged. The fingerprint (visible row count + sum of row versions
 * per table) is taken inside the caller's RLS transaction and BEFORE the data, so any insert/update/delete —
 * including archiving — changes it and the next request recomputes; a write racing a read can only make the
 * stored copy newer than its fingerprint, never stale. A hit is 1 statement (the fingerprint) instead of the aggregate read, without the stale-KPI risk
 * of a time-only cache: the TTL only bounds memory, because reuse still requires an identical
 * fingerprint. Bounded (16 scopes, 5 min TTL, matching the engine cache);
 * MIS_ENGINE_CACHE=off disables it together with the engine cache. Callers get a clone, never the stored object.
 */
const BD_DASHBOARD_TABLES = [
  "bd_companies",
  "bd_enquiries",
  "bd_work_orders",
  "bd_followup_tasks",
  "bd_quotations",
  "bd_invoices",
  "bd_payment_allocations",
  "bd_payments",
  "bd_service_types",
  "bd_lead_sources",
] as const
const BD_DASHBOARD_TTL_MS = 5 * 60_000
const BD_DASHBOARD_MAX = 16
type BdDashboard = Awaited<ReturnType<typeof computeDashboardData>>
const bdDashboardCache = new Map<string, { fingerprint: string; data: BdDashboard; expires: number }>()

async function bdDashboardFingerprint(db: ReturnType<typeof getUserDb>): Promise<string> {
  const parts = BD_DASHBOARD_TABLES.map(
    (t) => sql`(SELECT count(*) || ':' || coalesce(sum(xmin::text::bigint), 0) FROM ${sql.identifier(t)})`,
  )
  const res = await db.execute(sql`SELECT concat_ws('|', ${sql.join(parts, sql`, `)}) AS fp`)
  const row = (Array.isArray(res) ? res[0] : (res as { rows: unknown[] }).rows[0]) as { fp: string }
  return String(row.fp)
}

async function _dashboardData() {
  const me = await requirePermission("bd:view")
  const db = getUserDb()
  // For an employee the check costs as much as the figures: row security looks at every record on its own.
  if (serverEnv.MIS_ENGINE_CACHE === "off" || me.role === "employee") return computeDashboardData(me, db)
  // Scope: employee dashboards are filtered to their own rows, and "due today / collected today" depend on the date.
  const scope = [me.id, me.role, me.orgRole ?? "", getCurrentOrgId() ?? me.activeOrganisationId ?? "", isoToday()].join("|")
  const fingerprint = await bdDashboardFingerprint(db)
  const now = Date.now()
  const hit = bdDashboardCache.get(scope)
  if (hit) {
    bdDashboardCache.delete(scope)
    if (hit.fingerprint === fingerprint && hit.expires > now) {
      bdDashboardCache.set(scope, hit) // most recently used last
      if (serverEnv.MIS_QUERY_LOG === "1") console.log("[bd-dashboard-cache] hit")
      return structuredClone(hit.data)
    }
  }
  if (serverEnv.MIS_QUERY_LOG === "1") console.log("[bd-dashboard-cache] miss")
  const data = await computeDashboardData(me, db)
  bdDashboardCache.set(scope, { fingerprint, data: structuredClone(data), expires: now + BD_DASHBOARD_TTL_MS })
  while (bdDashboardCache.size > BD_DASHBOARD_MAX) bdDashboardCache.delete(bdDashboardCache.keys().next().value!)
  return data
}

/** A draft closed without ever being sent. It left Draft, but it must not count as a sent quotation. `id` names the quotation's id column. */
const neverSent = (id: string) =>
  sql<boolean>`EXISTS (SELECT 1 FROM bd_quotation_history h WHERE h.quotation_id = ${sql.raw(id)} AND h.from_status = 'Draft' AND h.to_status IN ('Rejected', 'Expired'))`

/** Nothing of an archived company is counted: the lists leave it out, so a figure that kept it could never be explained. `alias` has company_id. */
const companyLive = (alias: string) =>
  archiveSchemaReady()
    ? sql` AND NOT EXISTS (SELECT 1 FROM bd_companies c WHERE c.id = ${sql.identifier(alias)}.company_id AND c.archived_at IS NOT NULL)`
    : sql``
const liveCompany = (companyId: AnyColumn) =>
  archiveSchemaReady() ? sql`NOT EXISTS (SELECT 1 FROM bd_companies c WHERE c.id = ${companyId} AND c.archived_at IS NOT NULL)` : undefined

async function computeDashboardData(me: Awaited<ReturnType<typeof requirePermission>>, db: ReturnType<typeof getUserDb>) {
  // ONE statement for every slim, SQL-scoped row set the aggregation reads. This used to be 7 selects
  // (enquiries/work/follow-ups/quotes/invoices/allocations/lookups) serialised on the single pooled
  // socket — Promise.all cannot parallelise pool max 1 — so a fingerprint-cache miss (cold instance,
  // any BD write, TTL expiry) paid 7 sequential round trips before the BD home could render. The row
  // shapes below are exactly what those selects returned; the aggregation after this is unchanged.
  const mineEnquiry = me.role === "employee" ? sql`AND e.assignee_id = ${me.id}` : sql``
  const mineWork = me.role === "employee" ? sql`AND w.assignee_id = ${me.id}` : sql``
  type Lookup = { id: string; organisationId: string; name: string; active: boolean; sortOrder: number }
  type Batch = {
    enquiries: {
      id: string
      status: string
      enquiryDate: string
      leadSourceId: string | null
      serviceTypeId: string | null
      assigneeId: string | null
    }[]
    work: { id: string; status: string; assigneeId: string | null }[]
    followups: { enquiryId: string; scheduledDate: string }[]
    quotes: { enquiryId: string; status: string; currency: string; neverSent: boolean }[]
    invoices: { id: string; workOrderId: string; currency: string; amountMinor: number; invoiceDate: string }[]
    allocations: {
      allocation: { invoiceId: string; amountMinor: number; allocatedAt: string; reversesAllocationId: string | null }
      payment: { currency: string; paymentDate: string; reversesPaymentId: string | null }
    }[]
    services: Lookup[]
    sources: Lookup[]
    board: Board
  }
  const res = await db.execute(sql`
    SELECT
      (SELECT coalesce(json_agg(t), '[]'::json) FROM (
        SELECT e.id, e.status, e.enquiry_date AS "enquiryDate", e.lead_source_id AS "leadSourceId",
               e.service_type_id AS "serviceTypeId", e.assignee_id AS "assigneeId"
        FROM bd_enquiries e WHERE true ${notArchivedSql("e")} ${companyLive("e")} ${mineEnquiry}
      ) t) AS enquiries,
      (SELECT coalesce(json_agg(t), '[]'::json) FROM (
        SELECT w.id, w.status, w.assignee_id AS "assigneeId"
        FROM bd_work_orders w WHERE true ${notArchivedSql("w")} ${companyLive("w")} ${mineWork}
      ) t) AS work,
      (SELECT coalesce(json_agg(t), '[]'::json) FROM (
        SELECT f.enquiry_id AS "enquiryId", f.scheduled_date AS "scheduledDate"
        FROM bd_followup_tasks f
        JOIN bd_enquiries e ON e.id = f.enquiry_id
        WHERE f.status = 'Pending' ${notArchivedSql("e")} ${companyLive("e")} ${mineEnquiry}
      ) t) AS followups,
      (SELECT coalesce(json_agg(t), '[]'::json) FROM (
        SELECT q.enquiry_id AS "enquiryId", q.status, q.currency, ${neverSent("q.id")} AS "neverSent"
        FROM bd_quotations q
        JOIN bd_enquiries e ON e.id = q.enquiry_id
        WHERE true ${notArchivedSql("q")} ${notArchivedSql("e")} ${companyLive("e")} ${mineEnquiry}
      ) t) AS quotes,
      (SELECT coalesce(json_agg(t), '[]'::json) FROM (
        SELECT i.id, i.work_order_id AS "workOrderId", i.currency, i.amount_minor AS "amountMinor", i.invoice_date AS "invoiceDate"
        FROM bd_invoices i
        JOIN bd_work_orders w ON w.id = i.work_order_id
        WHERE true ${notArchivedSql("i")} ${notArchivedSql("w")} ${companyLive("w")} ${mineWork}
      ) t) AS invoices,
      (SELECT coalesce(json_agg(t), '[]'::json) FROM (
        SELECT json_build_object(
                 'invoiceId', a.invoice_id, 'amountMinor', a.amount_minor,
                 'allocatedAt', a.allocated_at, 'reversesAllocationId', a.reverses_allocation_id
               ) AS allocation,
               json_build_object(
                 'currency', p.currency, 'paymentDate', p.payment_date, 'reversesPaymentId', p.reverses_payment_id
               ) AS payment
        FROM bd_payment_allocations a
        JOIN bd_payments p ON p.id = a.payment_id
        JOIN bd_invoices i ON i.id = a.invoice_id
        JOIN bd_work_orders w ON w.id = i.work_order_id
        WHERE true ${notArchivedSql("p")} ${notArchivedSql("i")} ${notArchivedSql("w")} ${companyLive("w")} ${mineWork}
      ) t) AS allocations,
      (SELECT coalesce(json_agg(t), '[]'::json) FROM (
        SELECT id, organisation_id AS "organisationId", name, active, sort_order AS "sortOrder"
        FROM bd_service_types ORDER BY sort_order
      ) t) AS services,
      (SELECT coalesce(json_agg(t), '[]'::json) FROM (
        SELECT id, organisation_id AS "organisationId", name, active, sort_order AS "sortOrder"
        FROM bd_lead_sources ORDER BY sort_order
      ) t) AS sources,
      ${boardSql(me)} AS board
  `)
  const { enquiries, work, followups, quotes, invoices, allocations, services, sources, board } = (
    Array.isArray(res) ? res[0] : (res as { rows: unknown[] }).rows[0]
  ) as Batch
  const todayDate = isoToday()
  const currencyList = [...new Set([...quotes.map((x) => x.currency), ...invoices.map((x) => x.currency)])].sort()
  const financial = currencyList.map((currency) => {
    const inv = invoices.filter((x) => x.currency === currency)
    const outstanding = outstandingAsOf(inv, allocations, todayDate)
    const collected = allocations
      .filter((x) => x.payment.currency === currency && x.payment.paymentDate === todayDate && !x.payment.reversesPaymentId)
      .reduce((sum, x) => sum + (x.allocation.reversesAllocationId ? -x.allocation.amountMinor : x.allocation.amountMinor), 0)
    return {
      currency,
      invoicedMinor: inv.reduce((sum, x) => sum + x.amountMinor, 0),
      collectedMinor: collected,
      outstandingMinor: outstanding,
    }
  })
  // Chart series: last 6 calendar months (IST), money in major units per currency - currencies are never combined.
  const months = lastMonths(todayDate, 6)
  const monthOf = (date: string) => date.slice(0, 7)
  const sourceName = new Map(sources.map((x) => [x.id, x.name]))
  const serviceName = new Map(services.map((x) => [x.id, x.name]))
  const sourceTotals = new Map<string, number>()
  for (const e of enquiries) {
    const n = (e.leadSourceId && sourceName.get(e.leadSourceId)) || "Unspecified"
    sourceTotals.set(n, (sourceTotals.get(n) ?? 0) + 1)
  }
  const rankedSources = [...sourceTotals.entries()].sort((a, b) => b[1] - a[1])
  const topSources = rankedSources.slice(0, rankedSources.length > 5 ? 4 : 5).map(([n]) => n)
  const sourceBucket = (e: (typeof enquiries)[number]) => {
    const n = (e.leadSourceId && sourceName.get(e.leadSourceId)) || "Unspecified"
    return topSources.includes(n) ? n : "Other"
  }
  const sourceSeries = [...topSources, ...(rankedSources.length > 5 ? ["Other"] : [])].map((label, i) => ({ key: `s${i + 1}`, label }))
  const enquiryTrend = months.map((m) => {
    const row: Record<string, string | number> = { label: m.label }
    for (const s of sourceSeries)
      row[s.key] = enquiries.filter((e) => monthOf(e.enquiryDate) === m.key && sourceBucket(e) === s.label).length
    return row
  })
  const moneyTrend = months.map((m) => {
    const row: Record<string, string | number> = { label: m.label }
    for (const c of currencyList) {
      row[`invoiced_${c}`] =
        invoices.filter((x) => x.currency === c && monthOf(x.invoiceDate) === m.key).reduce((a, x) => a + x.amountMinor, 0) / 100
      row[`collected_${c}`] =
        allocations
          .filter((x) => x.payment.currency === c && monthOf(x.payment.paymentDate) === m.key)
          .reduce((a, x) => a + (x.allocation.reversesAllocationId ? -x.allocation.amountMinor : x.allocation.amountMinor), 0) / 100
    }
    return row
  })
  const nonDraftQuotes = quotes.filter((x) => x.status !== "Draft" && !x.neverSent)
  const pipeline = [
    ["Enquiries", enquiries.length],
    ["Interested or later", enquiries.filter((x) => ["Interested", "Quoted", "Work Confirmed"].includes(x.status)).length],
    ["Quotes sent", nonDraftQuotes.length],
    ["Quotes accepted", quotes.filter((x) => x.status === "Accepted").length],
    ["Work orders", work.length],
    ["Work completed", work.filter((x) => x.status === "Completed").length],
    ["Invoices", invoices.length],
  ].map(([label, total]) => ({
    label: label as string,
    total: total as number,
    pctOfEnquiries: enquiries.length ? Math.round(((total as number) / enquiries.length) * 100) : null,
  }))
  const statusBreakdown = ENQUIRY_STATUSES.map((status) => ({ status, enquiries: enquiries.filter((x) => x.status === status).length }))
  const serviceRows = [...new Set(enquiries.map((e) => (e.serviceTypeId && serviceName.get(e.serviceTypeId)) || "Unspecified"))]
    .map((service) => {
      const ids = new Set(
        enquiries.filter((e) => ((e.serviceTypeId && serviceName.get(e.serviceTypeId)) || "Unspecified") === service).map((e) => e.id),
      )
      return {
        service,
        enquiries: ids.size,
        quoted: new Set(nonDraftQuotes.filter((q) => ids.has(q.enquiryId)).map((q) => q.enquiryId)).size,
      }
    })
    .sort((a, b) => b.enquiries - a.enquiries)
    .slice(0, 8)
  return {
    today: todayDate,
    board,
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
    charts: {
      enquiryTrend,
      sourceSeries,
      sourceTotals: rankedSources.map(([label, value]) => ({ label, value })),
      moneyTrend,
      pipeline,
      statusBreakdown,
      serviceRows,
    },
  }
}

/** Query-backed BD slice for the combined MIS; source and employee dimensions stay BD-only. */
async function _bdReport(from: string, to: string) {
  const me = await requirePermission("bd:view"),
    db = getUserDb()
  // History events are bucketed by IST calendar date (localDate below): bound changed_at in SQL to the
  // same window instead of loading every quotation/work history row ever written (weekly page).
  const eventFrom = new Date(`${from}T00:00:00+05:30`)
  const eventTo = new Date(new Date(`${to}T00:00:00+05:30`).getTime() + 86_400_000)
  const mineEnquiry = me.role === "employee" ? eq(s.bdEnquiries.assigneeId, me.id) : undefined
  const mineWork = me.role === "employee" ? eq(s.bdWorkOrders.assigneeId, me.id) : undefined
  const owed = owedOn(me, [to])
  // Slim columns and SQL scoping throughout, the history tables only for the period, and all of it in one statement.
  const [
    allEnquiries,
    followUps,
    tasks,
    quotes,
    quoteHistory,
    work,
    workHistory,
    invoices,
    allocations,
    payments,
    lookups,
    users,
    owedRows,
  ] = await together(
    db,
    db
      .select({
        id: s.bdEnquiries.id,
        companyId: s.bdEnquiries.companyId,
        enquiryDate: s.bdEnquiries.enquiryDate,
        status: s.bdEnquiries.status,
        leadSourceId: s.bdEnquiries.leadSourceId,
        serviceTypeId: s.bdEnquiries.serviceTypeId,
        assigneeId: s.bdEnquiries.assigneeId,
      })
      .from(s.bdEnquiries)
      .where(and(notArchived(s.bdEnquiries.archivedAt), liveCompany(s.bdEnquiries.companyId), mineEnquiry)),
    db
      .select({ enquiryId: s.bdFollowUps.enquiryId, actualDate: s.bdFollowUps.actualDate, outcome: s.bdFollowUps.outcome })
      .from(s.bdFollowUps)
      .where(and(gte(s.bdFollowUps.actualDate, from), lte(s.bdFollowUps.actualDate, to))),
    db
      .select({
        enquiryId: s.bdFollowUpTasks.enquiryId,
        scheduledDate: s.bdFollowUpTasks.scheduledDate,
        status: s.bdFollowUpTasks.status,
      })
      .from(s.bdFollowUpTasks)
      .where(eq(s.bdFollowUpTasks.status, "Pending")),
    db
      .select({
        id: s.bdQuotations.id,
        enquiryId: s.bdQuotations.enquiryId,
        quoteDate: s.bdQuotations.quoteDate,
        status: s.bdQuotations.status,
        currency: s.bdQuotations.currency,
        amountMinor: s.bdQuotations.amountMinor,
        neverSent: neverSent('"bd_quotations"."id"'),
      })
      .from(s.bdQuotations)
      .where(notArchived(s.bdQuotations.archivedAt)),
    // Sent, Accepted and Rejected events in the period: the quotation counts below count distinct quotations from these.
    db
      .select({
        quotationId: s.bdQuotationHistory.quotationId,
        toStatus: s.bdQuotationHistory.toStatus,
        changedAt: s.bdQuotationHistory.changedAt,
      })
      .from(s.bdQuotationHistory)
      .where(
        and(
          inArray(s.bdQuotationHistory.toStatus, ["Sent", "Accepted", "Rejected"]),
          gte(s.bdQuotationHistory.changedAt, eventFrom),
          lt(s.bdQuotationHistory.changedAt, eventTo),
        ),
      ),
    db
      .select({
        id: s.bdWorkOrders.id,
        companyId: s.bdWorkOrders.companyId,
        assigneeId: s.bdWorkOrders.assigneeId,
        status: s.bdWorkOrders.status,
      })
      .from(s.bdWorkOrders)
      .where(and(notArchived(s.bdWorkOrders.archivedAt), liveCompany(s.bdWorkOrders.companyId), mineWork)),
    db
      .select({ workOrderId: s.bdWorkHistory.workOrderId, toStatus: s.bdWorkHistory.toStatus, changedAt: s.bdWorkHistory.changedAt })
      .from(s.bdWorkHistory)
      .where(and(gte(s.bdWorkHistory.changedAt, eventFrom), lt(s.bdWorkHistory.changedAt, eventTo))),
    db
      .select({
        id: s.bdInvoices.id,
        workOrderId: s.bdInvoices.workOrderId,
        currency: s.bdInvoices.currency,
        amountMinor: s.bdInvoices.amountMinor,
        invoiceDate: s.bdInvoices.invoiceDate,
        dueDate: s.bdInvoices.dueDate,
      })
      .from(s.bdInvoices)
      .where(and(lte(s.bdInvoices.invoiceDate, to), notArchived(s.bdInvoices.archivedAt))),
    db
      .select({
        allocation: {
          invoiceId: s.bdPaymentAllocations.invoiceId,
          amountMinor: s.bdPaymentAllocations.amountMinor,
          allocatedAt: s.bdPaymentAllocations.allocatedAt,
          createdAt: s.bdPaymentAllocations.createdAt,
          reversesAllocationId: s.bdPaymentAllocations.reversesAllocationId,
        },
        payment: { currency: s.bdPayments.currency, paymentDate: s.bdPayments.paymentDate },
      })
      .from(s.bdPaymentAllocations)
      .innerJoin(s.bdPayments, eq(s.bdPayments.id, s.bdPaymentAllocations.paymentId))
      .where(and(lte(s.bdPayments.paymentDate, to), notArchived(s.bdPayments.archivedAt))),
    db
      .select({
        companyId: s.bdPayments.companyId,
        currency: s.bdPayments.currency,
        amountMinor: s.bdPayments.amountMinor,
        paymentDate: s.bdPayments.paymentDate,
        reversesPaymentId: s.bdPayments.reversesPaymentId,
      })
      .from(s.bdPayments)
      .where(and(lte(s.bdPayments.paymentDate, to), notArchived(s.bdPayments.archivedAt), liveCompany(s.bdPayments.companyId))),
    lookupsRead(false),
    db.select({ id: s.user.id, name: s.user.name }).from(s.user),
    owed.read,
  )
  const { sources, services } = lookupsOf(lookups)
  const [owing] = owed.of(owedRows)
  let enquiries = allEnquiries
  let scopedWork = work
  if (me.role === "employee") {
    enquiries = enquiries.filter((x) => x.assigneeId === me.id)
    scopedWork = work.filter((x) => x.assigneeId === me.id)
  }
  const enquiryIds = new Set(enquiries.map((x) => x.id)),
    workIds = new Set(scopedWork.map((x) => x.id))
  const scopedQuotes = quotes.filter((x) => enquiryIds.has(x.enquiryId))
  const scopedInvoices = invoices.filter((x) => workIds.has(x.workOrderId))
  const invoiceIds = new Set(scopedInvoices.map((x) => x.id))
  const scopedAllocations = allocations.filter((x) => invoiceIds.has(x.allocation.invoiceId))
  const selected = (date: string) => date >= from && date <= to
  const selectedEvents = (date: Date) => selected(localDate(date))
  const newEnquiries = enquiries.filter((x) => selected(x.enquiryDate))
  const periodFollowups = followUps.filter((x) => enquiryIds.has(x.enquiryId) && selected(x.actualDate))
  const periodQuotes = scopedQuotes.filter((x) => selected(x.quoteDate))
  const quoteIds = new Set(scopedQuotes.map((x) => x.id))
  const accepted = quoteHistory.filter((x) => quoteIds.has(x.quotationId) && x.toStatus === "Accepted" && selectedEvents(x.changedAt))
  const periodWorkHistory = workHistory.filter((x) => workIds.has(x.workOrderId) && selectedEvents(x.changedAt))
  const periodInvoices = scopedInvoices.filter((x) => selected(x.invoiceDate))
  const periodEndTs = new Date(`${to}T23:59:59.999+05:30`).getTime()
  // Gross payments received: employees only see payments of companies on their own enquiries/work.
  const scopedCompanyIds = new Set([...enquiries.map((x) => x.companyId), ...scopedWork.map((x) => x.companyId)])
  const scopedPayments = me.role === "employee" ? payments.filter((x) => scopedCompanyIds.has(x.companyId)) : payments
  const moneyExtras = new Map(
    bdMoneyExtras(scopedQuotes, new Set(accepted.map((x) => x.quotationId)), scopedPayments, from, to).map((x) => [x.currency, x]),
  )
  // Paid per invoice up to the end of the period, added up once: a scan of every allocation per invoice took seconds with 1,000+ invoices.
  const paidOn = new Map<string, number>()
  for (const { allocation: a, payment } of scopedAllocations) {
    if (payment.paymentDate > to || new Date(a.allocatedAt).getTime() > periodEndTs || new Date(a.createdAt).getTime() > periodEndTs)
      continue
    paidOn.set(a.invoiceId, (paidOn.get(a.invoiceId) ?? 0) + (a.reversesAllocationId ? -a.amountMinor : a.amountMinor))
  }
  const unpaid = (invoice: { id: string; amountMinor: number }) => Math.max(invoice.amountMinor - (paidOn.get(invoice.id) ?? 0), 0)
  const byCurrency = [
    ...new Set([
      ...scopedInvoices.map((x) => x.currency),
      ...scopedQuotes.map((x) => x.currency),
      ...scopedPayments.map((x) => x.currency),
      ...owing.filter((x) => x.minor > 0).map((x) => x.currency),
    ]),
  ]
    .sort()
    .map((currency) => {
      const inv = scopedInvoices.filter((x) => x.currency === currency && x.invoiceDate <= to)
      const collected = scopedAllocations.reduce((sum, x) => {
        const collectionDate = x.allocation.reversesAllocationId ? localDate(x.allocation.allocatedAt) : x.payment.paymentDate
        if (
          x.payment.currency !== currency ||
          !selected(collectionDate) ||
          new Date(x.allocation.allocatedAt).getTime() > periodEndTs ||
          new Date(x.allocation.createdAt).getTime() > periodEndTs
        )
          return sum
        return sum + (x.allocation.reversesAllocationId ? -x.allocation.amountMinor : x.allocation.amountMinor)
      }, 0)
      const invoiced = periodInvoices.filter((x) => x.currency === currency).reduce((sum, x) => sum + x.amountMinor, 0)
      // A period that is still running ends in the future: an invoice due tomorrow is not late today.
      const lateBefore = to < isoToday() ? to : isoToday()
      const overdue = inv.filter((invoice) => invoice.dueDate && invoice.dueDate < lateBefore && unpaid(invoice) > 0).length
      const extra = moneyExtras.get(currency)
      return {
        currency,
        quotedMinor: extra?.quotedMinor ?? 0,
        quotedCount: extra?.quotedCount ?? 0,
        acceptedQuotedMinor: extra?.acceptedQuotedMinor ?? 0,
        invoicedMinor: invoiced,
        paymentsReceivedMinor: extra?.paymentsReceivedMinor ?? 0,
        paymentsReceivedCount: extra?.paymentsReceivedCount ?? 0,
        collectedMinor: collected,
        outstandingMinor: owing.find((x) => x.currency === currency)?.minor ?? 0,
        overdueInvoices: overdue,
      }
    })
  const groupCount = (field: "leadSourceId" | "serviceTypeId" | "assigneeId", rows = newEnquiries) => {
    const names = field === "leadSourceId" ? sources : field === "serviceTypeId" ? services : users
    const known = new Set(names.map((item) => item.id))
    const grouped = names
      .map((item) => ({ id: item.id, name: item.name, count: rows.filter((x) => x[field] === item.id).length }))
      .filter((x) => x.count)
    // Enquiries with no source/service/assignee (or one since removed) still count: without this bucket the
    // breakdown showed 0 / summed below "received" whenever the field was left blank on entry.
    const unspecified = rows.filter((x) => x[field] == null || !known.has(x[field] as never)).length
    if (unspecified) grouped.push({ id: "unspecified" as never, name: "Unspecified", count: unspecified })
    return grouped.sort((a, b) => b.count - a.count)
  }
  const pendingTasks = tasks.filter((x) => x.status === "Pending" && enquiryIds.has(x.enquiryId))
  // Everything still open by the end of the period. "Overdue" is the part whose date has really passed: in a week that is
  // not over yet, a follow-up planned for tomorrow is due, not overdue (same reference date as the recruitment figures).
  const upcoming = pendingTasks.filter((x) => x.scheduledDate <= to).length
  const overdueBefore = to < isoToday() ? to : isoToday()
  const overdueTasks = pendingTasks.filter((x) => x.scheduledDate < overdueBefore).length
  const eventCount = (rows: typeof periodFollowups, outcome: string) => rows.filter((x) => x.outcome === outcome).length
  return {
    period: { from, to },
    /** The period is still running (or ahead): its outstanding balance is today's. */
    outstandingIsNow: to >= isoToday(),
    enquiries: {
      received: newEnquiries.length,
      interested: newEnquiries.filter((x) => x.status === "Interested").length,
      notInterested: newEnquiries.filter((x) => x.status === "Not Interested").length,
      closedNoResponse: newEnquiries.filter((x) => x.status === "Closed - No Response").length,
    },
    followUps: {
      completed: periodFollowups.length,
      noResponse: eventCount(periodFollowups, "No Response"),
      callback: eventCount(periodFollowups, "Callback Requested"),
      due: upcoming,
      overdue: overdueTasks,
    },
    quotations: {
      created: periodQuotes.length,
      // Quotations sent in the period, from the status history like "accepted": counting the current status dropped a
      // quotation from "sent" as soon as the client accepted or rejected it.
      sent: new Set(
        quoteHistory
          .filter((x) => quoteIds.has(x.quotationId) && x.toStatus === "Sent" && selectedEvents(x.changedAt))
          .map((x) => x.quotationId),
      ).size,
      accepted: accepted.length,
      // By the date it was rejected, like sent and accepted: by quotation date, last week's quotation rejected today was in no count of today.
      rejected: new Set(
        quoteHistory
          .filter((x) => quoteIds.has(x.quotationId) && x.toStatus === "Rejected" && selectedEvents(x.changedAt))
          .map((x) => x.quotationId),
      ).size,
    },
    work: {
      started: periodWorkHistory.filter((x) => x.toStatus === "In Progress").length,
      completed: periodWorkHistory.filter((x) => x.toStatus === "Completed").length,
      inProgress: scopedWork.filter((x) => x.status === "In Progress").length,
    },
    invoices: { issued: periodInvoices.length, overdue: byCurrency.reduce((sum, x) => sum + x.overdueInvoices, 0) },
    finance: byCurrency,
    bySource: groupCount("leadSourceId"),
    byService: groupCount("serviceTypeId"),
    byEmployee: groupCount("assigneeId"),
  }
}

/** BD payments received in each range (see bdReceived), limited like bdReport: an employee only sees the companies of their own records. */
const _bdPaymentsReceived = async (ranges: Range[]) => bdReceived(getUserDb(), ranges, ownPayments(await requirePermission("bd:view")))
const ownPayments = (me: Me) =>
  me.role === "employee"
    ? sql`AND (EXISTS (SELECT 1 FROM bd_enquiries e WHERE e.company_id = p.company_id AND e.assignee_id = ${me.id} AND e.archived_at IS NULL)
          OR EXISTS (SELECT 1 FROM bd_work_orders w WHERE w.company_id = p.company_id AND w.assignee_id = ${me.id} AND w.archived_at IS NULL))`
    : undefined

type Me = { id: string; role: string }
export type BdOwed = { currency: string; minor: number }[]

/**
 * Business Development money billed and not paid, one list per date, in a single statement. The one definition behind every
 * "outstanding" total. Today or later (or null) means right now: every live invoice less the payments dated up to today, as on the
 * Business Development home and the invoice list. An earlier date is the balance at the end of that day, as it was known then.
 * An employee only sees their own work.
 */
async function _bdOutstanding(dates: (string | null)[]): Promise<BdOwed[]> {
  const me = await requirePermission("bd:view")
  if (!dates.length) return []
  const owed = owedOn(me, dates)
  return owed.of(executeRows<OwedRow>(await getUserDb().execute(owed.read)))
}
type OwedRow = Record<string, string | number>
/** The same as a query and the reading of its answer, for the period report. */
function owedOn(me: Me, dates: (string | null)[]) {
  const now = isoToday()
  const points = dates.map((d) => (d && d < now ? { asOf: d, past: true } : { asOf: now, past: false }))
  const paid = points.map(({ asOf }, i) => {
    const end = new Date(new Date(`${asOf}T00:00:00+05:30`).getTime() + 86_400_000).toISOString()
    return sql`sum(CASE WHEN a.reverses_allocation_id IS NULL THEN a.amount_minor ELSE -a.amount_minor END) FILTER (
      WHERE p.payment_date <= ${asOf}::date AND a.allocated_at < ${end}::timestamptz AND a.created_at < ${end}::timestamptz) AS ${sql.raw(`p${i}`)}`
  })
  const sums = points.map(
    ({ asOf, past }, i) =>
      sql`coalesce(sum(greatest(i.amount_minor - coalesce(${sql.raw(`x.p${i}`)}, 0), 0))${
        past ? sql` FILTER (WHERE i.invoice_date <= ${asOf}::date)` : sql``
      }, 0)::bigint AS ${sql.raw(`o${i}`)}`,
  )
  const read = sql<OwedRow>`
    SELECT i.currency, ${sql.join(sums, sql`, `)}
    FROM bd_invoices i
    JOIN bd_work_orders w ON w.id = i.work_order_id
    LEFT JOIN (
      SELECT a.invoice_id, ${sql.join(paid, sql`, `)}
      FROM bd_payment_allocations a JOIN bd_payments p ON p.id = a.payment_id
      WHERE true ${notArchivedSql("p")} GROUP BY a.invoice_id
    ) x ON x.invoice_id = i.id
    WHERE true ${notArchivedSql("i")} ${notArchivedSql("w")} ${companyLive("w")} ${me.role === "employee" ? sql`AND w.assignee_id = ${me.id}` : sql``}
    GROUP BY i.currency ORDER BY i.currency`
  return {
    read,
    of: (rows: OwedRow[]): BdOwed[] => points.map((_, i) => rows.map((x) => ({ currency: String(x.currency), minor: Number(x[`o${i}`]) }))),
  }
}

/** Money on an invoice: allocations minus reversed allocations. */
const allocatedToInvoice = () =>
  sql`coalesce((select sum(case when a.reverses_allocation_id is null then a.amount_minor else -a.amount_minor end) from bd_payment_allocations a join bd_payments p on p.id = a.payment_id where a.invoice_id = "bd_invoices"."id"${notArchivedSql("p")}), 0)`

/**
 * Business Development work waiting today: calls due and overdue (an employee's own only), and overdue invoices for finance roles.
 * `callsDay`: the organisation's own day, for the menu badge.
 */
const _bdWaiting = async (callsDay?: string) => (await waitingRead(await requirePermission("bd:view"), callsDay))[0]
/** The same for the menu badges, in one statement with the calls that are not Business Development and whether any invoice can be paid. */
async function _bdWaitingAnd<T>(day: string, other: SQL<T>) {
  const me = await requirePermission("bd:view")
  const [[waiting], rest, [unpaid]] = await together(
    getUserDb(),
    waitingRead(me, day),
    other,
    can(me.role, "bd:finance") ? unpaidRead() : sql<{ owed: boolean }>`SELECT false AS owed`,
  )
  return { waiting, rest: rest as T[], owed: unpaid.owed }
}
function waitingRead(me: Me, callsDay = isoToday()) {
  const db = getUserDb(),
    todayDate = isoToday()
  const mine = me.role === "employee" ? eq(s.bdEnquiries.assigneeId, me.id) : undefined
  const calls = db
    .select({
      tasksDue: sql<number>`count(*) filter (where ${s.bdFollowUpTasks.scheduledDate} = ${callsDay})::int`.as("tasks_due"),
      tasksOverdue: sql<number>`count(*) filter (where ${s.bdFollowUpTasks.scheduledDate} < ${callsDay})::int`.as("tasks_overdue"),
    })
    .from(s.bdFollowUpTasks)
    .innerJoin(s.bdEnquiries, eq(s.bdEnquiries.id, s.bdFollowUpTasks.enquiryId))
    .where(
      and(
        notArchived(s.bdEnquiries.archivedAt),
        liveCompany(s.bdEnquiries.companyId),
        eq(s.bdFollowUpTasks.status, "Pending"),
        lte(s.bdFollowUpTasks.scheduledDate, callsDay),
        mine,
      ),
    )
    .as("calls")
  // Overdue = past its due date with something still unpaid (allocations minus reversed allocations).
  // `invoicesDue`: to collect now, that is late, due today, or without a date to wait for.
  const late = db
    .select({
      invoicesOverdue: sql<number>`count(*) filter (where ${s.bdInvoices.dueDate} < ${todayDate})::int`.as("invoices_overdue"),
      invoicesDue: sql<number>`count(*)::int`.as("invoices_due"),
    })
    .from(s.bdInvoices)
    .where(
      and(
        notArchived(s.bdInvoices.archivedAt),
        or(isNull(s.bdInvoices.dueDate), lte(s.bdInvoices.dueDate, todayDate)),
        sql`${s.bdInvoices.amountMinor} > ${allocatedToInvoice()}`,
        financeOnly(me),
      ),
    )
    .as("late")
  return db
    .select({
      tasksDue: calls.tasksDue,
      tasksOverdue: calls.tasksOverdue,
      invoicesOverdue: late.invoicesOverdue,
      invoicesDue: late.invoicesDue,
    })
    .from(calls)
    .crossJoin(late)
}
/** Money counts are for finance roles; for the others they are 0 and no invoice is read. */
const financeOnly = (me: Me) => (can(me.role, "bd:finance") ? undefined : sql`false`)

/**
 * What is still open without being late: enquiries nobody has quoted or planned a call for, and invoices not paid yet. For the
 * dashboard's "Do this next" only; the bell and the menu badges count what is due.
 */
const _bdOpenWork = async () => (await openWorkRead(await requirePermission("bd:view")))[0]
function openWorkRead(me: Me) {
  const db = getUserDb()
  const toQuote = db
    .select({ enquiries: count().as("enquiries") })
    .from(s.bdEnquiries)
    .where(
      and(
        notArchived(s.bdEnquiries.archivedAt),
        liveCompany(s.bdEnquiries.companyId),
        inArray(s.bdEnquiries.status, TO_QUOTE),
        sql`NOT EXISTS (SELECT 1 FROM bd_followup_tasks t WHERE t.enquiry_id = "bd_enquiries"."id" AND t.status = 'Pending')`,
        me.role === "employee" ? eq(s.bdEnquiries.assigneeId, me.id) : undefined,
      ),
    )
    .as("to_quote")
  const unpaid = db
    .select({ invoices: count().as("invoices") })
    .from(s.bdInvoices)
    .where(
      and(
        notArchived(s.bdInvoices.archivedAt),
        or(isNull(s.bdInvoices.dueDate), gte(s.bdInvoices.dueDate, isoToday())),
        sql`${s.bdInvoices.amountMinor} > ${allocatedToInvoice()}`,
        financeOnly(me),
      ),
    )
    .as("unpaid")
  return db.select({ enquiries: toQuote.enquiries, invoices: unpaid.invoices }).from(toQuote).crossJoin(unpaid)
}

/**
 * What the first screen of the Dashboard, Weekly and Monthly MIS asks of Business Development, in one statement. `received` and `owed` have one entry per range and date asked for.
 */
async function _bdOverview(ranges: Range[], dates: (string | null)[]) {
  const me = await requirePermission("bd:view")
  const received = receivedIn(ranges, ownPayments(me)),
    owed = owedOn(me, dates)
  const [paid, due, [waiting], [open]] = await together(getUserDb(), received.read, owed.read, waitingRead(me), openWorkRead(me))
  return { received: received.of(paid), owed: owed.of(due), waiting, open }
}
export type BdOverview = Awaited<ReturnType<typeof _bdOverview>>

/**
 * The Business Development part of the notification bell: quotation decisions and payments from the last `days` days,
 * plus how many follow-up tasks are due today / overdue and how many invoices are overdue. Scoped exactly like the
 * lists: employees only see their own enquiries; payments and invoices need bd:finance. Small, bounded queries.
 */
async function _notificationFeed(days = 7) {
  const me = await requirePermission("bd:view")
  const db = getUserDb(),
    todayDate = isoToday()
  const since = new Date(Date.now() - days * 86_400_000)
  const mine = me.role === "employee" ? eq(s.bdEnquiries.assigneeId, me.id) : undefined
  const quotesRead = db
    .select({
      id: s.bdQuotations.id,
      number: s.bdQuotations.quoteNumber,
      status: s.bdQuotations.status,
      amountMinor: s.bdQuotations.amountMinor,
      currency: s.bdQuotations.currency,
      at: s.bdQuotations.updatedAt,
      company: s.bdCompanies.name,
    })
    .from(s.bdQuotations)
    .innerJoin(s.bdEnquiries, eq(s.bdEnquiries.id, s.bdQuotations.enquiryId))
    .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdQuotations.companyId))
    .where(
      and(
        notArchived(s.bdQuotations.archivedAt),
        notArchived(s.bdEnquiries.archivedAt),
        notArchived(s.bdCompanies.archivedAt),
        inArray(s.bdQuotations.status, ["Accepted", "Rejected", "Expired"]),
        gte(s.bdQuotations.updatedAt, since),
        mine,
      ),
    )
    .orderBy(desc(s.bdQuotations.updatedAt))
    .limit(10)
  // Someone else's payments only: your own entry is not news to you. Reversals are not "received".
  const paymentsRead = db
    .select({
      id: s.bdPayments.id,
      amountMinor: s.bdPayments.amountMinor,
      currency: s.bdPayments.currency,
      at: s.bdPayments.createdAt,
      company: s.bdCompanies.name,
    })
    .from(s.bdPayments)
    .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdPayments.companyId))
    .where(
      and(
        notArchived(s.bdPayments.archivedAt),
        notArchived(s.bdCompanies.archivedAt),
        gte(s.bdPayments.createdAt, since),
        isNull(s.bdPayments.reversesPaymentId),
        or(isNull(s.bdPayments.recordedBy), ne(s.bdPayments.recordedBy, me.id)),
        financeOnly(me),
      ),
    )
    .orderBy(desc(s.bdPayments.createdAt))
    .limit(10)
  const [quotes, [waiting], payments] = await together(db, quotesRead, waitingRead(me), paymentsRead)
  return {
    today: todayDate,
    quotes,
    payments,
    ...waiting,
  }
}

export const dashboardData = bdRead("dashboardData", _dashboardData)
export const bdReport = bdRead("bdReport", _bdReport)
export const bdOutstanding = bdRead("bdOutstanding", _bdOutstanding)
export const bdPaymentsReceived = bdRead("bdPaymentsReceived", _bdPaymentsReceived)
export const bdWaiting = bdRead("bdWaiting", _bdWaiting)
export const bdWaitingAnd = bd(_bdWaitingAnd)
export const bdOpenWork = bdRead("bdOpenWork", _bdOpenWork)
const readOverview = bdRead("bdOverview", _bdOverview)
/** null: could not be read. The page then says so instead of showing part of the money as all of it. */
export const bdOverview = (ranges: Range[], dates: (string | null)[]): Promise<BdOverview | null> =>
  readOverview(ranges, dates).catch((e: unknown) => {
    console.error("[dashboard] business development:", safeErrorFacts(e))
    return null
  })
export const notificationFeed = bd(_notificationFeed)
