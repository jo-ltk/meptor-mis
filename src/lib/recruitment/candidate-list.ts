import "server-only"
import { and, asc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm"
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
  const list = await leadList<CandidateView, CandidateRow>(
    db,
    {
      type: "candidate",
      columns: { jobRole: s.leads.jobRole, email: s.leads.email },
      categories: { active: ["open", "on_hold"], joined: ["won"], closed: ["lost"] },
      search: [s.leads.jobRole],
    },
    input,
  )
  const ids = list.rows.filter((r) => !isFinished(r.stageCategory)).map((r) => r.id)
  const { candidateSubmissions: cv } = s
  const shares =
    ids.length && (await vacanciesReady(db))
      ? await db
          .select({ of: cv.candidateLeadId, interviewStage: cv.interviewStage, interviewDate: cv.interviewDate, outcome: cv.outcome })
          .from(cv)
          .innerJoin(s.leads, eq(s.leads.id, cv.employerLeadId))
          .where(
            and(
              eq(cv.organisationId, input.organisationId),
              inArray(cv.candidateLeadId, ids),
              inArray(cv.outcome, ["pending", "shortlisted", "selected"]),
              isNull(s.leads.archivedAt),
            ),
          )
      : []
  const share = (id: string) =>
    mostUrgent(
      shares.filter((x) => x.of === id),
      input.today,
    )
  return { ...list, rows: list.rows.map((r): CandidateRow => ({ ...r, share: share(r.id) })) }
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
