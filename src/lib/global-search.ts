/** Records for the Ctrl+K palette: recruitment leads, BD companies and enquiries, matched by name, ID, phone or e-mail. */
import { and, desc, eq, inArray, lte, or, sql, type AnyColumn } from "drizzle-orm"
import type { DbOrTx } from "@/db"
import * as s from "@/db/schema"
import { contactSearchKeys } from "@/lib/contact-search"
import { emailKeySql, phoneKeySql } from "@/lib/contact-keys"
import { formatDate } from "@/lib/dates"
import type { LeadType } from "@/lib/domain"

export type SearchRecord = { kind: LeadType | "company" | "enquiry"; id: string; title: string; subtitle: string; href: string }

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
  bd: false | { companies: boolean; enquiries: boolean; assigneeId?: string }
}

export async function searchRecords(tx: DbOrTx, scope: SearchScope, raw: string): Promise<SearchRecord[]> {
  const q = raw.trim().toLowerCase().slice(0, 100)
  if (q.length < 2) return []
  const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`
  const { email, phone } = contactSearchKeys(q)
  const text = (column: AnyColumn) => sql`lower(coalesce(${column}, '')) LIKE ${like}`
  const contact = (emailColumn: AnyColumn, phoneColumn: AnyColumn) =>
    email ? sql`${emailKeySql(emailColumn)} = ${email}` : phone ? sql`${phoneKeySql(phoneColumn)} = ${phone}` : undefined
  // Works before and after the BD archive columns exist (migration 0056).
  const live = (table: typeof s.bdCompanies | typeof s.bdEnquiries) => sql`to_jsonb(${table}) ->> 'archived_at' IS NULL`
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
          live(s.bdCompanies),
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
          live(s.bdEnquiries),
          live(s.bdCompanies),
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
  return found
}
