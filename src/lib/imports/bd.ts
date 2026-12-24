/**
 * Business Development rows of an Excel import. One row = one enquiry of one company. The company is reused when we already
 * have it by name. Nothing here reads or writes recruitment leads.
 */
import "server-only"
import { randomUUID } from "node:crypto"
import { and, eq, getTableColumns, sql } from "drizzle-orm"
import type { PgColumn, PgTable } from "drizzle-orm/pg-core"
import type { DbOrTx, Tx } from "@/db"
import * as s from "@/db/schema"
import { companyNameKey } from "@/lib/business-development/rules"
import { normaliseKey } from "@/lib/domain"

type Normalised = Record<string, unknown>
const str = (v: unknown) => (v === null || v === undefined || v === "" ? null : String(v))

export const describeEnquiry = (n: Normalised) => str(n.description) ?? str(n.service_name) ?? "Imported enquiry"

/** The same company asking for the same thing (on the same day, when the file has a date) is the same enquiry. */
export function bdEnquiryKeys(n: Normalised): { undated: string; dated: string } {
  const undated = `${companyNameKey(str(n.company_name))}|${normaliseKey(describeEnquiry(n))}`
  return { undated, dated: `${undated}|${n.enquiry_date}` }
}
export const hasOwnDate = (n: Normalised) => !(n.defaulted as string[] | undefined)?.includes("enquiry_date")

/** Keys of the enquiries already in the MIS → enquiry id. Archived ones count too: staff removed them on purpose. */
export async function existingEnquiryKeys(db: DbOrTx) {
  const rows = await db
    .select({
      id: s.bdEnquiries.id,
      company_name: s.bdCompanies.name,
      description: s.bdEnquiries.description,
      enquiry_date: s.bdEnquiries.enquiryDate,
    })
    .from(s.bdEnquiries)
    .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdEnquiries.companyId))
  const keys = new Map<string, string>()
  for (const r of rows) {
    const k = bdEnquiryKeys(r)
    keys.set(k.undated, r.id)
    keys.set(k.dated, r.id)
  }
  return keys
}

/**
 * INSERT of many rows naming only the given columns. Drizzle's own insert lists every column of the table, including the
 * archive columns that a database before migration 0056 does not have (see insertBdRow).
 */
async function insertMany(tx: Tx, table: PgTable, rows: Record<string, unknown>[]) {
  if (!rows.length) return
  const columns = getTableColumns(table) as Record<string, PgColumn>
  const keys = Object.keys(rows[0])
  await tx.execute(
    sql`insert into ${table} (${sql.join(
      keys.map((k) => sql.identifier(columns[k].name)),
      sql`, `,
    )}) values ${sql.join(
      rows.map(
        (r) =>
          sql`(${sql.join(
            keys.map((k) => sql`${r[k] ?? null}`),
            sql`, `,
          )})`,
      ),
      sql`, `,
    )}`,
  )
}

/** Saves the rows and returns the enquiry id of each, in order. */
export async function insertBdEnquiries(tx: Tx, organisationId: string, userId: string, rows: Normalised[]): Promise<string[]> {
  if (!rows.length) return []
  // Same lock as "Add company": two imports, or an import and a form, cannot create the same company twice.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`bd-company:${organisationId}`}, 0))`)
  const existing = await tx
    .select({ id: s.bdCompanies.id, name: s.bdCompanies.name })
    .from(s.bdCompanies)
    .where(eq(s.bdCompanies.organisationId, organisationId))
  const companyIds = new Map(existing.map((c) => [companyNameKey(c.name), c.id]))
  const idsByName = (list: { id: number; name: string }[]) => new Map(list.map((x) => [normaliseKey(x.name), x.id]))
  const sources = idsByName(
    await tx
      .select({ id: s.bdLeadSources.id, name: s.bdLeadSources.name })
      .from(s.bdLeadSources)
      .where(and(eq(s.bdLeadSources.organisationId, organisationId), eq(s.bdLeadSources.active, true))),
  )
  const services = idsByName(
    await tx
      .select({ id: s.bdServiceTypes.id, name: s.bdServiceTypes.name })
      .from(s.bdServiceTypes)
      .where(and(eq(s.bdServiceTypes.organisationId, organisationId), eq(s.bdServiceTypes.active, true))),
  )

  const companies: Record<string, unknown>[] = []
  const enquiries = rows.map((n) => {
    const name = String(n.company_name)
    const key = companyNameKey(name)
    const contact = { contact: str(n.contact_person)?.slice(0, 180) ?? null, phone: str(n.phone), email: str(n.email) }
    let companyId = companyIds.get(key)
    if (!companyId) {
      companyId = randomUUID()
      companyIds.set(key, companyId)
      companies.push({
        id: companyId,
        organisationId,
        name,
        industry: str(n.industry)?.slice(0, 120) ?? null,
        ...contact,
        address: str(n.address)?.slice(0, 600) ?? null,
        createdBy: userId,
      })
    }
    const sourceId = sources.get(normaliseKey(n.source_name)) ?? null
    const serviceId = services.get(normaliseKey(n.service_name)) ?? null
    // BD records have no "extra details": what has no field of its own is kept readable in the notes.
    const notes = [
      str(n.notes),
      n.source_name && !sourceId ? `Source: ${n.source_name}` : null,
      n.service_name && !serviceId && n.description ? `Service: ${n.service_name}` : null,
      ...Object.entries((n.extra as Normalised) ?? {}).map(([k, v]) => `${k}: ${v}`),
    ].filter(Boolean)
    return {
      id: randomUUID(),
      organisationId,
      companyId,
      ...contact,
      enquiryDate: n.enquiry_date,
      leadSourceId: sourceId,
      serviceTypeId: serviceId,
      description: describeEnquiry(n),
      priority: str(n.priority) ?? "normal",
      status: "New",
      notes: notes.length ? notes.join("\n").slice(0, 4000) : null,
      createdBy: userId,
    }
  })
  await insertMany(tx, s.bdCompanies, companies)
  await insertMany(tx, s.bdEnquiries, enquiries)
  return enquiries.map((e) => e.id)
}
