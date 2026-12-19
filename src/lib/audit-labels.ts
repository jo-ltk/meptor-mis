import "server-only"
import { sql, type SQL } from "drizzle-orm"
import type { Tx } from "@/db"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type AuditRowLike = { organisationId: string | null; entity: string | null; entityId: string | null; details: unknown }

/**
 * Record names for one page of audit entries (id -> readable name), so the log shows "ACME Ltd" or "INV-0042" instead of a
 * truncated UUID. One union query for the whole page; everything runs in the caller's organisation transaction,
 * so RLS keeps it to this organisation. People are resolved only through this organisation's membership (never by bare user id).
 * Lookups that fail (e.g. a feature's tables missing) are skipped: the page then shows the short id.
 */
export async function resolveAuditNames(tx: Tx, rows: AuditRowLike[]): Promise<Record<string, string>> {
  const ids = new Map<string, Set<string>>()
  const userIds = new Set<string>()
  let organisationId: string | null = null
  const add = (entity: string, id: string | null | undefined) => {
    if (!id || !UUID.test(id)) return
    if (!ids.has(entity)) ids.set(entity, new Set())
    ids.get(entity)!.add(id)
  }
  for (const r of rows) {
    organisationId ??= r.organisationId
    if (r.entity && r.entityId) add(r.entity, r.entityId)
    const d = r.details && typeof r.details === "object" && !Array.isArray(r.details) ? (r.details as Record<string, unknown>) : {}
    if (typeof d.targetUserId === "string") userIds.add(d.targetUserId)
    if (r.entity === "user" && r.entityId) userIds.add(r.entityId)
    for (const [k, v] of Object.entries(d)) {
      if (typeof v !== "string" || !UUID.test(v)) continue
      if (k === "companyId" || k === "possibleDuplicateOf") add("bd_company", v)
      else if (k === "enquiryId") add("bd_enquiry", v)
      else if (k === "vacancyId") add("vacancy", v)
      else if (/^(lead|candidate|employer|candidateLead|employerLead|relatedLead)Id$/.test(k)) add("lead", v)
    }
  }

  const names: Record<string, string> = {}
  // ONE union query for every record type on the page. This used to be up to ~11 sequential
  // lookups, each wrapped in SAVEPOINT/RELEASE (3 round trips each on the single pooled
  // connection), which made the audit page crawl. Ids are UUID-validated above and bound as
  // parameters; table/column names are fixed literals here, never client input. Every branch
  // is also organisation-filtered explicitly, so names cannot leak across tenants where RLS
  // is bypassed (local PGlite) and the planner can use the org indexes.
  const org = organisationId && UUID.test(organisationId) ? organisationId : null
  const inList = (want: string[]) => sql.join(want.map((id) => sql`${id}::uuid`), sql`, `)
  const orgFilter = (alias: string) => (org ? sql` and ${sql.identifier(alias)}.organisation_id = ${org}::uuid` : sql``)
  const parts: SQL[] = []
  const branch = (entity: string, select: (want: string[]) => SQL) => {
    const want = [...(ids.get(entity) ?? [])]
    if (want.length) parts.push(select(want))
  }
  branch("lead", (w) => sql`select id::text as id, name from leads where id in (${inList(w)})${orgFilter("leads")}`)
  branch("vacancy", (w) => sql`select id::text as id, title as name from vacancies where id in (${inList(w)})${orgFilter("vacancies")}`)
  branch("bd_company", (w) => sql`select id::text as id, name from bd_companies where id in (${inList(w)})${orgFilter("bd_companies")}`)
  branch(
    "bd_enquiry",
    (w) =>
      sql`select e.id::text as id, 'Enquiry – ' || c.name as name from bd_enquiries e join bd_companies c on c.id = e.company_id where e.id in (${inList(w)})${org ? sql` and e.organisation_id = ${org}::uuid` : sql``}`,
  )
  branch("bd_quotation", (w) => sql`select id::text as id, quote_number as name from bd_quotations where id in (${inList(w)})${orgFilter("bd_quotations")}`)
  branch("bd_work_order", (w) => sql`select id::text as id, order_number as name from bd_work_orders where id in (${inList(w)})${orgFilter("bd_work_orders")}`)
  branch("bd_invoice", (w) => sql`select id::text as id, invoice_number as name from bd_invoices where id in (${inList(w)})${orgFilter("bd_invoices")}`)
  branch("import_batch", (w) => sql`select id::text as id, original_filename as name from import_batches where id in (${inList(w)})${orgFilter("import_batches")}`)
  branch("income_entry", (w) => sql`select id::text as id, external_id as name from income_entries where id in (${inList(w)})${orgFilter("income_entries")}`)
  if (org) {
    branch(
      "organisation_member",
      (w) =>
        sql`select m.id::text as id, coalesce(nullif(u.name, ''), u.email) as name from organisation_members m join "user" u on u.id = m.user_id where m.organisation_id = ${org}::uuid and m.id in (${inList(w)})`,
    )
    const people = [...userIds].filter((id) => id.length <= 200)
    if (people.length)
      parts.push(
        sql`select m.user_id as id, coalesce(nullif(u.name, ''), u.email) as name from organisation_members m join "user" u on u.id = m.user_id where m.organisation_id = ${org}::uuid and m.user_id in (${sql.join(people.map((id) => sql`${id}`), sql`, `)})`,
      )
  }
  if (!parts.length) return names
  // One savepoint around the single lookup: a failed cosmetic lookup (e.g. a feature table not
  // installed yet) must not poison the page transaction; the page then shows short ids.
  let sp = false
  try {
    await tx.execute(sql`SAVEPOINT audit_names`)
    sp = true
  } catch {
    // not in a transaction: run directly
  }
  try {
    const res = await tx.execute(sql.join(parts, sql` union all `))
    const rows = (Array.isArray(res) ? res : ((res as { rows?: unknown[] }).rows ?? [])) as { id: string; name: string | null }[]
    for (const r of rows) if (r.name) names[r.id] = r.name
    if (sp) await tx.execute(sql`RELEASE SAVEPOINT audit_names`)
  } catch {
    if (sp)
      try {
        await tx.execute(sql`ROLLBACK TO SAVEPOINT audit_names`)
        await tx.execute(sql`RELEASE SAVEPOINT audit_names`)
      } catch {
        // ignore: cosmetic lookup only
      }
  }
  return names
}
