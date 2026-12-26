import "server-only"
import { sql } from "drizzle-orm"
import type { DbOrTx } from "@/db"
import * as s from "@/db/schema"
import type { EmployerRow, EmployerView } from "./employer-view"
import { leadList, liveLeads, remembered, type LeadListInput } from "./lead-list"
import { teamNames } from "./team"
import { vacanciesReady } from "@/db/schema-requirements"

export { LEAD_PAGE_SIZE as EMPLOYER_PAGE_SIZE } from "./lead-list"

/** Kept with the extra columns (employer-view.ts); an imported header may be spelled in any case. */
const industry = sql<
  string | null
>`(SELECT nullif(trim(x.value), '') FROM jsonb_each_text(${s.leads.extra}) x WHERE lower(trim(x.key)) = 'industry' LIMIT 1)`

const openVacancies = sql`FROM ${s.vacancies} v WHERE v.employer_lead_id = ${s.leads.id} AND v.status = 'open'`

/** The employers, plus what each one is hiring for. */
export async function employerList(db: DbOrTx, input: LeadListInput<EmployerView>) {
  // The vacancies tables may still be missing or not granted (schema-requirements.ts): the list then works without them.
  const withVacancies = await vacanciesReady(db)
  const list = await leadList<EmployerView, EmployerRow>(
    db,
    {
      type: "employer",
      columns: {
        contactPerson: s.leads.contactPerson,
        email: s.leads.email,
        industry,
        positionsRequired: s.leads.positionsRequired,
        vacancyPositions: withVacancies ? sql`(SELECT sum(v.positions)::int FROM ${s.vacancies} v WHERE v.employer_lead_id = ${s.leads.id})` : sql`NULL`,
        openVacancies: withVacancies ? sql`(SELECT count(*)::int ${openVacancies})` : sql`0`,
        openPositions: withVacancies ? sql`(SELECT coalesce(sum(v.positions), 0)::int ${openVacancies})` : sql`0`,
        topVacancy: withVacancies
          ? sql`(SELECT v.title ${openVacancies} ORDER BY v.opened_date DESC, v.created_at DESC, v.id LIMIT 1)`
          : sql`NULL`,
      },
      categories: { active: ["open", "on_hold"], placed: ["won"], closed: ["lost"] },
      conditions: { hiring: withVacancies ? sql`EXISTS (SELECT 1 ${openVacancies})` : sql`false` },
      search: [s.leads.contactPerson, industry],
      searchAlso: withVacancies ? (like) => sql`EXISTS (SELECT 1 ${openVacancies} AND lower(v.title) LIKE ${like})` : undefined,
    },
    input,
  )
  /** False until the vacancies tables exist: nothing about vacancies is offered then. */
  return { ...list, withVacancies }
}

/** Industries already in use, offered while typing, and the team. */
export const employerSuggestions = remembered(async (db, scope) => {
  const live = liveLeads("employer", scope)
  const industries = await db.selectDistinct({ name: industry }).from(s.leads).where(live).orderBy(industry).limit(100)
  return { industries: industries.flatMap((x) => (x.name ? [x.name] : [])), team: await teamNames(db, scope.organisationId) }
})
