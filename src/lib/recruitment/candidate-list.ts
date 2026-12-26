import "server-only"
import { and, asc, eq, isNotNull, sql } from "drizzle-orm"
import type { DbOrTx } from "@/db"
import * as s from "@/db/schema"
import type { CandidateRow, CandidateView } from "./candidate-view"
import { leadList, liveLeads, remembered, type LeadListInput } from "./lead-list"
import { teamNames } from "./team"
import { isFinished } from "./lead-view"
import { mostUrgent } from "./next-step"
import { vacanciesReady } from "@/db/schema-requirements"

export { LEAD_PAGE_SIZE as CANDIDATE_PAGE_SIZE } from "./lead-list"

/** The candidates, plus the CV share of each that needs something first. */
export async function candidateList(db: DbOrTx, input: LeadListInput<CandidateView>) {
  const { candidateSubmissions: cv } = s
  type Share = Parameters<typeof mostUrgent>[0][number]
  const list = await leadList<CandidateView, CandidateRow & { shares: Share[] | null }>(
    db,
    {
      type: "candidate",
      columns: {
        jobRole: s.leads.jobRole,
        email: s.leads.email,
        shares: (await vacanciesReady(db))
          ? sql`(SELECT json_agg(json_build_object('interviewStage', cv.interview_stage, 'interviewDate', cv.interview_date, 'outcome', cv.outcome))
              FROM ${cv} cv JOIN leads employer ON employer.id = cv.employer_lead_id
              WHERE cv.organisation_id = ${input.organisationId} AND cv.candidate_lead_id = ${s.leads.id}
                AND cv.outcome IN ('pending', 'shortlisted', 'selected') AND employer.archived_at IS NULL)`
          : sql`NULL`,
      },
      categories: { active: ["open", "on_hold"], joined: ["won"], closed: ["lost"] },
      search: [s.leads.jobRole],
    },
    input,
  )
  const withShare = ({ shares, ...r }: (typeof list.rows)[number]): CandidateRow => ({
    ...r,
    share: mostUrgent((!isFinished(r.stageCategory) && shares) || [], input.today),
  })
  return { ...list, rows: list.rows.map(withShare), archived: list.archived.map(({ shares, ...r }): CandidateRow => (void shares, r)) }
}

/** The team, and the positions already in use here, offered while typing: a position worded like the vacancy is what makes the two match. */
export const candidateSuggestions = remembered(async (db, scope) => {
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
  return { jobRoles: [...seen.values()], team: await teamNames(db, scope.organisationId) }
})
