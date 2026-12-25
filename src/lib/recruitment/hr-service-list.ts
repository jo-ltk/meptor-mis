import "server-only"
import { and, asc, eq, isNotNull, sql } from "drizzle-orm"
import type { DbOrTx } from "@/db"
import * as s from "@/db/schema"
import type { HrServiceRow, HrView } from "./hr-service-view"
import { leadList, leadOwners, liveLeads, type LeadListInput, type LeadScope } from "./lead-list"

const ofService = (column: "service_type" | "follow_up_date") =>
  sql`(SELECT h.${sql.raw(column)} FROM ${s.hrServiceLeads} h WHERE h.lead_id = ${s.leads.id})`
const service = ofService("service_type")

export const hrServiceList = (db: DbOrTx, input: LeadListInput<HrView>) =>
  leadList<HrView, HrServiceRow>(
    db,
    {
      type: "hr_service",
      columns: { contactPerson: s.leads.contactPerson, email: s.leads.email, serviceType: service },
      categories: { active: ["open", "on_hold"], converted: ["won"], closed: ["lost"] },
      // The same date as the Follow-ups page (reporting/load.ts): imports may only have filled the service's own one.
      followUp: sql`coalesce(${s.leads.nextFollowUpDate}, ${ofService("follow_up_date")})`,
      search: [s.leads.contactPerson, service],
    },
    input,
  )

/** The services from Settings first, then any other wording already in use; and the people enquiries are assigned to. */
export async function hrServiceSuggestions(db: DbOrTx, scope: LeadScope) {
  const listed = await db
    .select({ name: s.lookupValues.value })
    .from(s.lookupValues)
    .where(
      and(
        eq(s.lookupValues.organisationId, scope.organisationId),
        eq(s.lookupValues.list, "hr_service_type"),
        eq(s.lookupValues.isActive, true),
      ),
    )
    .orderBy(asc(s.lookupValues.sortOrder), asc(s.lookupValues.value))
  const used = await db
    .selectDistinct({ name: s.hrServiceLeads.serviceType })
    .from(s.hrServiceLeads)
    .where(and(eq(s.hrServiceLeads.organisationId, scope.organisationId), isNotNull(s.hrServiceLeads.serviceType)))
    .orderBy(asc(s.hrServiceLeads.serviceType))
    .limit(100)
  const seen = new Map<string, string>()
  for (const { name } of [...listed, ...used]) {
    const text = name?.trim()
    if (text && !seen.has(text.toLowerCase())) seen.set(text.toLowerCase(), text)
  }
  return { services: [...seen.values()], owners: await leadOwners(db, liveLeads("hr_service", scope)) }
}
