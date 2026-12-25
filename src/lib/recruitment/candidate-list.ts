import "server-only"
import { and, asc, eq, isNotNull, sql } from "drizzle-orm"
import type { DbOrTx } from "@/db"
import * as s from "@/db/schema"
import type { CandidateRow, CandidateView } from "./candidate-view"
import { leadList, leadOwners, liveLeads, type LeadListInput, type LeadScope } from "./lead-list"
import { vacanciesReady } from "./service"

export { LEAD_PAGE_SIZE as CANDIDATE_PAGE_SIZE } from "./lead-list"

export const candidateList = (db: DbOrTx, input: LeadListInput<CandidateView>) =>
  leadList<CandidateView, CandidateRow>(
    db,
    {
      type: "candidate",
      columns: { jobRole: s.leads.jobRole },
      categories: { active: ["open", "on_hold"], joined: ["won"], closed: ["lost"] },
      search: [s.leads.jobRole],
    },
    input,
  )

/** Positions and people already in use here, offered while typing: a position worded like the vacancy is what makes the two match. */
export async function candidateSuggestions(db: DbOrTx, scope: LeadScope) {
  const live = liveLeads("candidate", scope)
  const roles = await db
    .select({ role: s.leads.jobRole })
    .from(s.leads)
    .where(and(live, isNotNull(s.leads.jobRole)))
    .groupBy(s.leads.jobRole)
    .orderBy(sql`count(*) DESC`, asc(s.leads.jobRole))
    .limit(100)
  const open = (await vacanciesReady(db))
    ? await db
        .selectDistinct({ role: s.vacancies.title })
        .from(s.vacancies)
        .where(and(eq(s.vacancies.organisationId, scope.organisationId), eq(s.vacancies.status, "open")))
        .limit(100)
    : []
  const seen = new Map<string, string>()
  for (const { role } of [...open, ...roles]) {
    const text = role?.trim()
    if (text && !seen.has(text.toLowerCase())) seen.set(text.toLowerCase(), text)
  }
  return { jobRoles: [...seen.values()], owners: await leadOwners(db, live) }
}
