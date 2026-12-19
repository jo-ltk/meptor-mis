/** Business Development: dashboard, MIS report and notification feed. Public entry point remains ./service (barrel). */
import "server-only"
import { and, count, desc, eq, gte, inArray, isNull, lt, lte, ne, or, sql, type SQL } from "drizzle-orm"
import { getUserDb } from "@/db/rls"
import * as s from "@/db/schema"
import { can } from "@/lib/permissions"
import { ENQUIRY_STATUSES, outstandingAsOf } from "./rules"
import {
  isoToday,
  bd,
  bdRead,
  requirePermission,
  lastMonths,
  localDate,
  enquiryCols,
  quotationCols,
  workOrderCols,
  invoiceCols,
  paymentCols,
  notArchived,
  notArchivedSql,
} from "./shared"
import { bdMoneyExtras } from "./money-summary"

async function _dashboardData() {
  const me = await requirePermission("bd:view")
  const db = getUserDb()
  // Independent reads together: this was 8 sequential round trips before the BD home could render.
  const rows = await Promise.all([
    db.select(enquiryCols).from(s.bdEnquiries).where(notArchived(s.bdEnquiries.archivedAt)),
    db.select(workOrderCols).from(s.bdWorkOrders).where(notArchived(s.bdWorkOrders.archivedAt)),
    db.select().from(s.bdFollowUpTasks).where(eq(s.bdFollowUpTasks.status, "Pending")),
    db.select(quotationCols).from(s.bdQuotations).where(notArchived(s.bdQuotations.archivedAt)),
    db.select(invoiceCols).from(s.bdInvoices).where(notArchived(s.bdInvoices.archivedAt)),
    db
      .select({ allocation: s.bdPaymentAllocations, payment: paymentCols })
      .from(s.bdPaymentAllocations)
      .innerJoin(s.bdPayments, eq(s.bdPayments.id, s.bdPaymentAllocations.paymentId))
      .where(notArchived(s.bdPayments.archivedAt)),
    db.select().from(s.bdServiceTypes),
    db.select().from(s.bdLeadSources),
  ])
  let [enquiries, work, followups, quotes, invoices, allocations] = rows
  const services = rows[6]
  const sources = rows[7]
  // Children of archived parents leave the dashboard too (cascade normally archives them together).
  {
    const enquiryIds = new Set(enquiries.map((x) => x.id)),
      workIds = new Set(work.map((x) => x.id))
    followups = followups.filter((x) => enquiryIds.has(x.enquiryId))
    quotes = quotes.filter((x) => enquiryIds.has(x.enquiryId))
    invoices = invoices.filter((x) => workIds.has(x.workOrderId))
    const invoiceIds = new Set(invoices.map((x) => x.id))
    allocations = allocations.filter((x) => invoiceIds.has(x.allocation.invoiceId))
  }
  if (me.role === "employee") {
    enquiries = enquiries.filter((x) => x.assigneeId === me.id)
    work = work.filter((x) => x.assigneeId === me.id)
    const enquiryIds = new Set(enquiries.map((x) => x.id)),
      workIds = new Set(work.map((x) => x.id))
    followups = followups.filter((x) => enquiryIds.has(x.enquiryId))
    quotes = quotes.filter((x) => enquiryIds.has(x.enquiryId))
    invoices = invoices.filter((x) => workIds.has(x.workOrderId))
    const invoiceIds = new Set(invoices.map((x) => x.id))
    allocations = allocations.filter((x) => invoiceIds.has(x.allocation.invoiceId))
  }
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
  const nonDraftQuotes = quotes.filter((x) => x.status !== "Draft")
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
    sources,
    services,
    users,
  ] = await Promise.all([
    db.select(enquiryCols).from(s.bdEnquiries).where(notArchived(s.bdEnquiries.archivedAt)),
    // Follow-ups are only ever read for the report period: filter by actual_date in SQL instead of loading every historical follow-up.
    db
      .select()
      .from(s.bdFollowUps)
      .where(and(gte(s.bdFollowUps.actualDate, from), lte(s.bdFollowUps.actualDate, to))),
    // Only pending tasks are ever used (for overdue/upcoming counts): filter in SQL.
    db.select().from(s.bdFollowUpTasks).where(eq(s.bdFollowUpTasks.status, "Pending")),
    db.select(quotationCols).from(s.bdQuotations).where(notArchived(s.bdQuotations.archivedAt)),
    db.select().from(s.bdQuotationHistory),
    db.select(workOrderCols).from(s.bdWorkOrders).where(notArchived(s.bdWorkOrders.archivedAt)),
    db.select().from(s.bdWorkHistory),
    // Invoices after the period end are never needed for outstanding/issued calculations.
    db
      .select(invoiceCols)
      .from(s.bdInvoices)
      .where(and(lte(s.bdInvoices.invoiceDate, to), notArchived(s.bdInvoices.archivedAt))),
    // Only payments on or before the period end can contribute to collected/outstanding figures.
    db
      .select({ allocation: s.bdPaymentAllocations, payment: paymentCols })
      .from(s.bdPaymentAllocations)
      .innerJoin(s.bdPayments, eq(s.bdPayments.id, s.bdPaymentAllocations.paymentId))
      .where(and(lte(s.bdPayments.paymentDate, to), notArchived(s.bdPayments.archivedAt))),
    // Payments after the period end never count as received in it.
    db
      .select(paymentCols)
      .from(s.bdPayments)
      .where(and(lte(s.bdPayments.paymentDate, to), notArchived(s.bdPayments.archivedAt))),
    db.select().from(s.bdLeadSources),
    db.select().from(s.bdServiceTypes),
    db.select({ id: s.user.id, name: s.user.name }).from(s.user),
  ])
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
  const byCurrency = [
    ...new Set([
      ...scopedInvoices.map((x) => x.currency),
      ...scopedQuotes.map((x) => x.currency),
      ...scopedPayments.map((x) => x.currency),
    ]),
  ]
    .sort()
    .map((currency) => {
      const inv = scopedInvoices.filter((x) => x.currency === currency && x.invoiceDate <= to)
      const outstanding = inv.reduce((sum, invoice) => {
        const rows = scopedAllocations.filter(
          (x) =>
            x.allocation.invoiceId === invoice.id &&
            x.payment.paymentDate <= to &&
            new Date(x.allocation.allocatedAt).getTime() <= periodEndTs &&
            new Date(x.allocation.createdAt).getTime() <= periodEndTs,
        )
        const net = rows.reduce((v, x) => v + (x.allocation.reversesAllocationId ? -x.allocation.amountMinor : x.allocation.amountMinor), 0)
        return sum + Math.max(invoice.amountMinor - net, 0)
      }, 0)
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
      const overdue = inv
        .filter((invoice) => invoice.dueDate && invoice.dueDate < to)
        .reduce((count, invoice) => {
          const net = scopedAllocations
            .filter(
              (x) =>
                x.allocation.invoiceId === invoice.id &&
                x.payment.paymentDate <= to &&
                new Date(x.allocation.createdAt).getTime() <= periodEndTs &&
                new Date(x.allocation.allocatedAt).getTime() <= periodEndTs,
            )
            .reduce((v, x) => v + (x.allocation.reversesAllocationId ? -x.allocation.amountMinor : x.allocation.amountMinor), 0)
          return count + (invoice.amountMinor - net > 0 ? 1 : 0)
        }, 0)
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
        outstandingMinor: outstanding,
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
  const upcoming = pendingTasks.filter((x) => x.scheduledDate === to).length
  const overdueTasks = pendingTasks.filter((x) => x.scheduledDate < to).length
  const eventCount = (rows: typeof periodFollowups, outcome: string) => rows.filter((x) => x.outcome === outcome).length
  return {
    period: { from, to },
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
      sent: periodQuotes.filter((x) => x.status === "Sent").length,
      accepted: accepted.length,
      rejected: periodQuotes.filter((x) => x.status === "Rejected").length,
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
  const quotes = await db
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
        inArray(s.bdQuotations.status, ["Accepted", "Rejected"]),
        gte(s.bdQuotations.updatedAt, since),
        mine,
      ),
    )
    .orderBy(desc(s.bdQuotations.updatedAt))
    .limit(10)
  const tasks = (range: SQL | undefined) =>
    db
      .select({ n: count() })
      .from(s.bdFollowUpTasks)
      .innerJoin(s.bdEnquiries, eq(s.bdEnquiries.id, s.bdFollowUpTasks.enquiryId))
      .where(and(notArchived(s.bdEnquiries.archivedAt), eq(s.bdFollowUpTasks.status, "Pending"), range, mine))
  const [due] = await tasks(eq(s.bdFollowUpTasks.scheduledDate, todayDate))
  const [overdue] = await tasks(lt(s.bdFollowUpTasks.scheduledDate, todayDate))
  if (!can(me.role, "bd:finance"))
    return {
      today: todayDate,
      quotes,
      payments: [],
      tasksDue: Number(due?.n ?? 0),
      tasksOverdue: Number(overdue?.n ?? 0),
      invoicesOverdue: 0,
    }
  // Someone else's payments only: your own entry is not news to you. Reversals are not "received".
  const payments = await db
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
      ),
    )
    .orderBy(desc(s.bdPayments.createdAt))
    .limit(10)
  // Overdue = past its due date with something still unpaid (allocations minus reversed allocations).
  const allocated = sql`coalesce((select sum(case when a.reverses_allocation_id is null then a.amount_minor else -a.amount_minor end) from bd_payment_allocations a join bd_payments p on p.id = a.payment_id where a.invoice_id = "bd_invoices"."id"${notArchivedSql("p")}), 0)`
  const [late] = await db
    .select({ n: count() })
    .from(s.bdInvoices)
    .where(and(notArchived(s.bdInvoices.archivedAt), lt(s.bdInvoices.dueDate, todayDate), sql`${s.bdInvoices.amountMinor} > ${allocated}`))
  return {
    today: todayDate,
    quotes,
    payments,
    tasksDue: Number(due?.n ?? 0),
    tasksOverdue: Number(overdue?.n ?? 0),
    invoicesOverdue: Number(late?.n ?? 0),
  }
}

export const dashboardData = bdRead("dashboardData", _dashboardData)
export const bdReport = bdRead("bdReport", _bdReport)
export const notificationFeed = bd(_notificationFeed)
