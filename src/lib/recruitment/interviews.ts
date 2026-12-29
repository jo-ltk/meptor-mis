import "server-only"
import { sql } from "drizzle-orm"
import type { DbOrTx } from "@/db"
import { rowsOf } from "@/db/rows"

export type Interview = {
  id: string
  candidateId: string
  candidate: string
  phone: string | null
  employer: string
  vacancyId: string | null
  title: string | null
  date: string
}

/**
 * Interviews with a date up to `until` whose result is not written down yet: the ones that have passed first, then the next ones.
 * `total` counts them all, `late` those whose day has passed.
 */
export async function interviewsWaiting(db: DbOrTx, organisationId: string, today: string, until: string, limit: number, owner?: string) {
  const result = await db.execute(sql`
    SELECT x.id, c.id AS "candidateId", c.name AS candidate, c.phone, e.name AS employer, x.vacancy_id AS "vacancyId", v.title,
           x.interview_date::text AS date,
           count(*) OVER ()::int AS total,
           count(*) FILTER (WHERE x.interview_date < ${today}::date) OVER ()::int AS late
    FROM candidate_submissions x
    JOIN leads c ON c.id = x.candidate_lead_id AND c.archived_at IS NULL
    JOIN leads e ON e.id = x.employer_lead_id AND e.archived_at IS NULL
    LEFT JOIN vacancies v ON v.id = x.vacancy_id
    WHERE x.organisation_id = ${organisationId}::uuid
      AND x.interview_stage = 'interview_scheduled' AND x.outcome IN ('pending', 'shortlisted')
      AND x.interview_date <= ${until}::date
      ${owner ? sql`AND lower(trim(c.assigned_to)) = ${owner.trim().toLowerCase()}` : sql``}
    ORDER BY x.interview_date, x.id
    LIMIT ${limit}
  `)
  const rows = rowsOf<Interview & { total: number; late: number }>(result)
  return { rows: rows.map(({ total, late, ...row }) => (void [total, late], row)), total: rows[0]?.total ?? 0, late: rows[0]?.late ?? 0 }
}
