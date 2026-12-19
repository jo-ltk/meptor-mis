import "server-only"
import { and, eq, inArray, sql } from "drizzle-orm"
import type { Tx } from "@/db"
import * as s from "@/db/schema"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type AuditRowLike = { organisationId: string | null; entity: string | null; entityId: string | null; details: unknown }

/**
 * Record names for one page of audit entries (id -> readable name), so the log shows "ACME Ltd" or "INV-0042" instead of a
 * truncated UUID. One small query per record type present on the page; everything runs in the caller's organisation transaction,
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
  const list = (entity: string) => [...(ids.get(entity) ?? [])]
  const run = async (entity: string, q: (ids: string[]) => Promise<{ id: string; name: string | null }[]>) => {
    const want = list(entity)
    if (!want.length) return
    // Savepoint per lookup: a failed lookup (e.g. a feature's tables not installed) must not poison the page's transaction.
    await safely(async () => {
      for (const r of await q(want)) if (r.name) names[r.id] = r.name
    })
  }
  const safely = async (fn: () => Promise<void>) => {
    let sp = false
    try {
      await tx.execute(sql`SAVEPOINT audit_names`)
      sp = true
    } catch {
      // not in a transaction: run directly
    }
    try {
      await fn()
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
  }

  // Sequential on purpose: one transaction = one connection.
  await run("lead", (w) => tx.select({ id: s.leads.id, name: s.leads.name }).from(s.leads).where(inArray(s.leads.id, w)))
  await run("vacancy", (w) => tx.select({ id: s.vacancies.id, name: s.vacancies.title }).from(s.vacancies).where(inArray(s.vacancies.id, w)))
  await run("bd_company", (w) => tx.select({ id: s.bdCompanies.id, name: s.bdCompanies.name }).from(s.bdCompanies).where(inArray(s.bdCompanies.id, w)))
  await run("bd_enquiry", (w) =>
    tx
      .select({ id: s.bdEnquiries.id, name: s.bdCompanies.name })
      .from(s.bdEnquiries)
      .innerJoin(s.bdCompanies, eq(s.bdCompanies.id, s.bdEnquiries.companyId))
      .where(inArray(s.bdEnquiries.id, w))
      .then((r) => r.map((x) => ({ id: x.id, name: x.name ? `Enquiry – ${x.name}` : null }))),
  )
  await run("bd_quotation", (w) =>
    tx.select({ id: s.bdQuotations.id, name: s.bdQuotations.quoteNumber }).from(s.bdQuotations).where(inArray(s.bdQuotations.id, w)),
  )
  await run("bd_work_order", (w) =>
    tx.select({ id: s.bdWorkOrders.id, name: s.bdWorkOrders.orderNumber }).from(s.bdWorkOrders).where(inArray(s.bdWorkOrders.id, w)),
  )
  await run("bd_invoice", (w) =>
    tx.select({ id: s.bdInvoices.id, name: s.bdInvoices.invoiceNumber }).from(s.bdInvoices).where(inArray(s.bdInvoices.id, w)),
  )
  await run("import_batch", (w) =>
    tx.select({ id: s.importBatches.id, name: s.importBatches.originalFilename }).from(s.importBatches).where(inArray(s.importBatches.id, w)),
  )
  await run("income_entry", (w) =>
    tx.select({ id: s.incomeEntries.id, name: s.incomeEntries.externalId }).from(s.incomeEntries).where(inArray(s.incomeEntries.id, w)),
  )
  if (organisationId) {
    const orgId = organisationId
    await run("organisation_member", (w) =>
      tx
        .select({ id: s.organisationMembers.id, name: s.user.name, email: s.user.email })
        .from(s.organisationMembers)
        .innerJoin(s.user, eq(s.user.id, s.organisationMembers.userId))
        .where(and(eq(s.organisationMembers.organisationId, orgId), inArray(s.organisationMembers.id, w)))
        .then((r) => r.map((x) => ({ id: x.id, name: x.name || x.email }))),
    )
    const people = [...userIds]
    if (people.length) {
      await safely(async () => {
        const r = await tx
          .select({ id: s.organisationMembers.userId, name: s.user.name, email: s.user.email })
          .from(s.organisationMembers)
          .innerJoin(s.user, eq(s.user.id, s.organisationMembers.userId))
          .where(and(eq(s.organisationMembers.organisationId, orgId), inArray(s.organisationMembers.userId, people)))
        for (const x of r) names[x.id] = x.name || x.email
      })
    }
  }
  return names
}
