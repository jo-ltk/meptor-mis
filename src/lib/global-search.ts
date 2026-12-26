/** Records for the Ctrl+K palette: recruitment leads and BD records (companies, enquiries, quotations, work orders, invoices, payments), matched by name, number, ID, phone or e-mail. */
import { and, desc, eq, inArray, isNull, lte, or, sql, type AnyColumn } from "drizzle-orm"
import type { DbOrTx } from "@/db"
import * as s from "@/db/schema"
import { contactSearchKeys } from "@/lib/contact-search"
import { emailKeySql, phoneKeySql } from "@/lib/contact-keys"
import { formatDate } from "@/lib/dates"
import { formatMoney } from "@/lib/format"
import type { LeadType } from "@/lib/domain"

export type SearchRecord = {
  kind: LeadType | "company" | "enquiry" | "quotation" | "work_order" | "invoice" | "payment"
  id: string
  title: string
  subtitle: string
  href: string
}

const PER_GROUP = 5
const LEAD_PATH: Record<LeadType, string> = {
  candidate: "/dashboard/candidates",
  employer: "/dashboard/employers",
  hr_service: "/dashboard/hr-services",
}
const LEAD_KIND: Record<LeadType, string> = { candidate: "Candidate", employer: "Employer", hr_service: "HR service" }

export type SearchScope = {
  organisationId: string
  /** Lead types this person may read (role and modules already applied). */
  leadTypes: LeadType[]
  /** Business Development records; `assigneeId` limits enquiries to the employee's own. */
  bd:
    | false
    | {
        companies: boolean
        enquiries: boolean
        quotations?: boolean
        workOrders?: boolean
        invoices?: boolean
        payments?: boolean
        assigneeId?: string
      }
}

export async function searchRecords(tx: DbOrTx, scope: SearchScope, raw: string): Promise<SearchRecord[]> {
  const q = raw.replaceAll("\0", "").trim().toLowerCase().slice(0, 100)
  if (q.length < 2) return []
  const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`
  const { email, phone } = contactSearchKeys(q)
  const text = (column: AnyColumn) => sql`lower(coalesce(${column}, '')) LIKE ${like}`
  const contact = (emailColumn: AnyColumn, phoneColumn: AnyColumn) =>
    email ? sql`${emailKeySql(emailColumn)} = ${email}` : phone ? sql`${phoneKeySql(phoneColumn)} = ${phone}` : undefined
  const found: SearchRecord[] = []

  if (scope.leadTypes.length) {
    // One statement for all types, five of each: active records first, newest first.
    const ranked = tx
      .select({
        id: s.leads.id,
        leadType: s.leads.leadType,
        rank: sql<number>`row_number() over (partition by ${s.leads.leadType} order by ${s.leads.archivedAt} IS NOT NULL, ${s.leads.enquiryDate} desc)`.as("rank"),
        name: s.leads.name,
        externalId: s.leads.externalId,
        location: s.leads.location,
        archivedAt: s.leads.archivedAt,
      })
      .from(s.leads)
      .where(
        and(
          eq(s.leads.organisationId, scope.organisationId),
          inArray(s.leads.leadType, scope.leadTypes),
          or(
            text(s.leads.name),
            text(s.leads.externalId),
            text(s.leads.location),
            text(s.leads.jobRole),
            contact(s.leads.email, s.leads.phone),
          ),
        ),
      )
      .as("ranked")
    const rows = await tx.select().from(ranked).where(lte(ranked.rank, PER_GROUP)).orderBy(ranked.rank)
    for (const type of scope.leadTypes)
      for (const r of rows.filter((x) => x.leadType === type))
        found.push({
          kind: type,
          id: r.id,
          title: r.name,
          subtitle: [LEAD_KIND[type], r.externalId, r.location, r.archivedAt ? "Archived" : null].filter(Boolean).join(" · "),
          href: `${LEAD_PATH[type]}?scope=all&lead=${r.id}`,
        })
  }

  if (scope.bd && scope.bd.companies) {
    const rows = await tx
      .select({ id: s.bdCompanies.id, name: s.bdCompanies.name, contact: s.bdCompanies.contact })
      .from(s.bdCompanies)
      .where(
        and(
          eq(s.bdCompanies.organisationId, scope.organisationId),
          isNull(s.bdCompanies.archivedAt),
          // Employees only see companies with an enquiry assigned to them (as on the Companies page).
          scope.bd.assigneeId
            ? sql`EXISTS (SELECT 1 FROM bd_enquiries e WHERE e.company_id = ${s.bdCompanies.id} AND e.assignee_id = ${scope.bd.assigneeId} AND e.archived_at IS NULL)`
            : undefined,
          or(text(s.bdCompanies.name), text(s.bdCompanies.contact), contact(s.bdCompanies.email, s.bdCompanies.phone)),
        ),
      )
      .orderBy(s.bdCompanies.name)
      .limit(PER_GROUP)
    for (const r of rows)
      found.push({
        kind: "company",
        id: r.id,
        title: r.name,
        subtitle: ["Company", r.contact].filter(Boolean).join(" · "),
        href: `/dashboard/companies/${r.id}`,
      })
  }

  if (scope.bd && scope.bd.enquiries) {
    const rows = await tx
      .select({
        id: s.bdEnquiries.id,
        company: s.bdCompanies.name,
        date: s.bdEnquiries.enquiryDate,
        status: s.bdEnquiries.status,
      })
      .from(s.bdEnquiries)
      .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdEnquiries.companyId))
      .where(
        and(
          eq(s.bdEnquiries.organisationId, scope.organisationId),
          isNull(s.bdEnquiries.archivedAt),
          isNull(s.bdCompanies.archivedAt),
          scope.bd.assigneeId ? eq(s.bdEnquiries.assigneeId, scope.bd.assigneeId) : undefined,
          or(
            text(s.bdCompanies.name),
            text(s.bdEnquiries.contact),
            text(s.bdEnquiries.description),
            contact(s.bdEnquiries.email, s.bdEnquiries.phone),
          ),
        ),
      )
      .orderBy(desc(s.bdEnquiries.enquiryDate))
      .limit(PER_GROUP)
    for (const r of rows)
      found.push({
        kind: "enquiry",
        id: r.id,
        title: `Enquiry — ${r.company}`,
        subtitle: ["Enquiry", formatDate(r.date), r.status].filter(Boolean).join(" · "),
        href: `/dashboard/enquiries/${r.id}`,
      })
  }
  if (scope.bd && scope.bd.quotations) {
    const rows = await tx
      .select({
        id: s.bdQuotations.id,
        number: s.bdQuotations.quoteNumber,
        company: s.bdCompanies.name,
        date: s.bdQuotations.quoteDate,
        status: s.bdQuotations.status,
        amountMinor: s.bdQuotations.amountMinor,
        currency: s.bdQuotations.currency,
      })
      .from(s.bdQuotations)
      .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdQuotations.companyId))
      .innerJoin(s.bdEnquiries, eq(s.bdEnquiries.id, s.bdQuotations.enquiryId))
      .where(
        and(
          eq(s.bdQuotations.organisationId, scope.organisationId),
          isNull(s.bdQuotations.archivedAt),
          isNull(s.bdCompanies.archivedAt),
          isNull(s.bdEnquiries.archivedAt),
          scope.bd.assigneeId ? eq(s.bdEnquiries.assigneeId, scope.bd.assigneeId) : undefined,
          or(text(s.bdQuotations.quoteNumber), text(s.bdCompanies.name), text(s.bdQuotations.description), text(s.bdQuotations.status)),
        ),
      )
      .orderBy(desc(s.bdQuotations.quoteDate))
      .limit(PER_GROUP)
    for (const r of rows)
      found.push({
        kind: "quotation",
        id: r.id,
        title: r.number,
        subtitle: ["Quotation", r.company, r.status, formatDate(r.date), formatMoney(r.amountMinor / 100, r.currency)].filter(Boolean).join(" · "),
        href: `/dashboard/quotations/${r.id}`,
      })
  }

  if (scope.bd && scope.bd.workOrders) {
    const rows = await tx
      .select({
        id: s.bdWorkOrders.id,
        number: s.bdWorkOrders.orderNumber,
        company: s.bdCompanies.name,
        date: s.bdWorkOrders.startDate,
        status: s.bdWorkOrders.status,
        amountMinor: s.bdWorkOrders.agreedAmountMinor,
        currency: s.bdWorkOrders.currency,
      })
      .from(s.bdWorkOrders)
      .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdWorkOrders.companyId))
      .where(
        and(
          eq(s.bdWorkOrders.organisationId, scope.organisationId),
          isNull(s.bdWorkOrders.archivedAt),
          isNull(s.bdCompanies.archivedAt),
          scope.bd.assigneeId ? eq(s.bdWorkOrders.assigneeId, scope.bd.assigneeId) : undefined,
          or(text(s.bdWorkOrders.orderNumber), text(s.bdCompanies.name), text(s.bdWorkOrders.description), text(s.bdWorkOrders.status)),
        ),
      )
      .orderBy(desc(s.bdWorkOrders.createdAt))
      .limit(PER_GROUP)
    for (const r of rows)
      found.push({
        kind: "work_order",
        id: r.id,
        title: r.number,
        subtitle: ["Work order", r.company, r.status, r.date ? formatDate(r.date) : null, formatMoney(r.amountMinor / 100, r.currency)]
          .filter(Boolean)
          .join(" · "),
        href: `/dashboard/work/${r.id}`,
      })
  }

  if (scope.bd && scope.bd.invoices) {
    const rows = await tx
      .select({
        id: s.bdInvoices.id,
        number: s.bdInvoices.invoiceNumber,
        company: s.bdCompanies.name,
        date: s.bdInvoices.invoiceDate,
        status: s.bdInvoices.status,
        amountMinor: s.bdInvoices.amountMinor,
        currency: s.bdInvoices.currency,
      })
      .from(s.bdInvoices)
      .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdInvoices.companyId))
      .innerJoin(s.bdWorkOrders, eq(s.bdWorkOrders.id, s.bdInvoices.workOrderId))
      .where(
        and(
          eq(s.bdInvoices.organisationId, scope.organisationId),
          isNull(s.bdInvoices.archivedAt),
          isNull(s.bdCompanies.archivedAt),
          isNull(s.bdWorkOrders.archivedAt),
          scope.bd.assigneeId ? eq(s.bdWorkOrders.assigneeId, scope.bd.assigneeId) : undefined,
          or(text(s.bdInvoices.invoiceNumber), text(s.bdCompanies.name), text(s.bdInvoices.status)),
        ),
      )
      .orderBy(desc(s.bdInvoices.invoiceDate))
      .limit(PER_GROUP)
    for (const r of rows)
      found.push({
        kind: "invoice",
        id: r.id,
        title: r.number,
        subtitle: ["Invoice", r.company, r.status, formatDate(r.date), formatMoney(r.amountMinor / 100, r.currency)].filter(Boolean).join(" · "),
        href: `/dashboard/invoices/${r.id}`,
      })
  }

  // The payments register is finance-only: employees (assignee-scoped) never get payment rows.
  if (scope.bd && scope.bd.payments && !scope.bd.assigneeId) {
    const rows = await tx
      .select({
        id: s.bdPayments.id,
        reference: s.bdPayments.reference,
        company: s.bdCompanies.name,
        date: s.bdPayments.paymentDate,
        method: s.bdPayments.method,
        amountMinor: s.bdPayments.amountMinor,
        currency: s.bdPayments.currency,
        reversesPaymentId: s.bdPayments.reversesPaymentId,
      })
      .from(s.bdPayments)
      .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdPayments.companyId))
      .where(
        and(
          eq(s.bdPayments.organisationId, scope.organisationId),
          isNull(s.bdPayments.archivedAt),
          isNull(s.bdCompanies.archivedAt),
          or(text(s.bdPayments.reference), text(s.bdCompanies.name), text(s.bdPayments.method), text(s.bdPayments.notes)),
        ),
      )
      .orderBy(desc(s.bdPayments.paymentDate))
      .limit(PER_GROUP)
    for (const r of rows)
      found.push({
        kind: "payment",
        id: r.id,
        title: r.reference || "Payment",
        subtitle: ["Payment", r.company, r.reversesPaymentId ? "Reversal" : r.method, formatDate(r.date), formatMoney(r.amountMinor / 100, r.currency)]
          .filter(Boolean)
          .join(" · "),
        href: "/dashboard/payments",
      })
  }

  return found
}
