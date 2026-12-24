import "server-only"
import { and, asc, desc, eq, isNotNull, isNull, sql, type SQL } from "drizzle-orm"
import type { DbOrTx } from "@/db"
import * as s from "@/db/schema"
import type { Range } from "@/lib/dates"
import { followableCategories, type StageCategory } from "@/lib/domain"
import { finishKeysetPage, keysetPredicate, parseDirCursor, queryDescending, type PageDirection } from "@/lib/pagination"
import { vacanciesReady } from "@/lib/recruitment/service"
import { UNASSIGNED, type CandidateRow, type CandidateSort, type CandidateView } from "@/lib/recruitment/candidate-view"

export const CANDIDATE_PAGE_SIZE = 50
export const ARCHIVED_MATCH_LIMIT = 50

export type CandidateListInput = {
  organisationId: string
  isDemo: boolean
  today: string
  overdueIncludesOnHold: boolean
  search?: string
  view?: CandidateView
  stageId?: number | null
  owner?: string
  sort?: CandidateSort
  /** Enquiry dates, when opened from a report of one period. */
  period?: Range | null
  cursor?: string | null
}

const CATEGORIES: Record<Exclude<CandidateView, "all" | "due">, StageCategory[]> = {
  active: ["open", "on_hold"],
  joined: ["won"],
  closed: ["lost"],
}

const inList = (values: readonly string[]) =>
  sql.join(
    values.map((v) => sql`${v}`),
    sql`, `,
  )

/** Joined and closed candidates have nothing left to follow up, whatever date an older import left on them. */
const followUp = sql<string | null>`CASE WHEN ${s.stageDefinitions.category} IN ('won', 'lost') THEN NULL ELSE ${s.leads.nextFollowUpDate} END`

const dueCondition = (x: Pick<CandidateListInput, "today" | "overdueIncludesOnHold">) =>
  sql`(${s.stageDefinitions.category} IN (${inList(followableCategories(x.overdueIncludesOnHold))}) AND ${s.leads.nextFollowUpDate} <= ${x.today}::date)`

/** Text matches anywhere in what the list shows, the e-mail and the CRM ID; four or more digits also match inside the phone number. */
function searchCondition(raw: string): SQL | undefined {
  const q = raw.trim().toLowerCase()
  if (!q) return undefined
  const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`
  const digits = /^\+?[0-9\s().\-/]+$/.test(q) ? q.replace(/\D/g, "").slice(-10) : ""
  const columns = [
    s.leads.name,
    s.leads.externalId,
    s.leads.email,
    s.leads.jobRole,
    s.leads.location,
    s.leads.assignedTo,
    s.leads.sourceRaw,
    s.leadSources.name,
    s.stageDefinitions.label,
  ]
  return sql`(${sql.join(
    [
      ...columns.map((c) => sql`lower(${c}) LIKE ${like}`),
      ...(digits.length >= 4 ? [sql`regexp_replace(${s.leads.phone}, '[^0-9]', '', 'g') LIKE ${`%${digits}%`}`] : []),
    ],
    sql` OR `,
  )})`
}

/**
 * What the list is ordered by, as one text value compared byte by byte so that it can be a paging cursor. "Newest" is the
 * enquiry date and then the moment it was added: a candidate just saved is on top of today's others.
 */
const SORT: Record<CandidateSort, { key: SQL<string>; descending: boolean }> = {
  newest: {
    key: sql<string>`(${s.leads.enquiryDate}::text || ' ' || to_char(${s.leads.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS.US')) COLLATE "C"`,
    descending: true,
  },
  followup: { key: sql<string>`coalesce((${followUp})::text, '9999-12-31') COLLATE "C"`, descending: false },
  name: { key: sql<string>`lower(${s.leads.name}) COLLATE "C"`, descending: false },
}

const rowColumns = {
  id: s.leads.id,
  externalId: s.leads.externalId,
  name: s.leads.name,
  phone: s.leads.phone,
  jobRole: s.leads.jobRole,
  location: s.leads.location,
  assignedTo: s.leads.assignedTo,
  enquiryDate: s.leads.enquiryDate,
  stageId: s.leads.stageId,
  stage: s.stageDefinitions.label,
  stageCategory: s.stageDefinitions.category,
  nextFollowUp: followUp,
  updatedAt: s.leads.updatedAt,
}
type Selected = Omit<CandidateRow, "version"> & { updatedAt: Date }
const toRow = ({ updatedAt, ...r }: Selected): CandidateRow => ({ ...r, version: updatedAt.toISOString() })

async function ownerNames(db: DbOrTx, live: SQL | undefined) {
  const rows = await db
    .selectDistinct({ name: s.leads.assignedTo })
    .from(s.leads)
    .where(and(live, isNotNull(s.leads.assignedTo)))
    .orderBy(asc(s.leads.assignedTo))
  return rows.map((x) => x.name!).filter((x) => x.trim())
}

/** One page of candidates with the counts of every view, read by plain queries (the reporting engine loads the whole history). */
export async function candidateList(db: DbOrTx, input: CandidateListInput) {
  const mine = and(
    eq(s.leads.organisationId, input.organisationId),
    eq(s.leads.leadType, "candidate"),
    eq(s.leads.isDemo, input.isDemo),
  )
  const live = and(mine, isNull(s.leads.archivedAt))
  const view = input.view ?? "all"
  const search = searchCondition(input.search ?? "")
  const where = and(
    live,
    search,
    view === "all"
      ? undefined
      : view === "due"
        ? dueCondition(input)
        : sql`${s.stageDefinitions.category} IN (${inList(CATEGORIES[view])})`,
    input.stageId ? eq(s.leads.stageId, input.stageId) : undefined,
    input.owner === UNASSIGNED
      ? sql`coalesce(trim(${s.leads.assignedTo}), '') = ''`
      : input.owner
        ? eq(s.leads.assignedTo, input.owner)
        : undefined,
    input.period ? sql`${s.leads.enquiryDate} BETWEEN ${input.period.from}::date AND ${input.period.to}::date` : undefined,
  )
  const { key, descending } = SORT[input.sort ?? "newest"]

  const read = async (raw: string | null) => {
    const { dir, cursor } = parseDirCursor(raw)
    const back = queryDescending(descending, dir)
    const found = await db
      .select({ ...rowColumns, ck: key })
      .from(s.leads)
      .innerJoin(s.stageDefinitions, eq(s.stageDefinitions.id, s.leads.stageId))
      .leftJoin(s.leadSources, eq(s.leadSources.id, s.leads.sourceId))
      .where(and(where, keysetPredicate(key, s.leads.id, cursor, dir, descending)))
      .orderBy(back ? desc(key) : asc(key), back ? desc(s.leads.id) : asc(s.leads.id))
      .limit(CANDIDATE_PAGE_SIZE + 1)
    return finishKeysetPage(
      found,
      CANDIDATE_PAGE_SIZE,
      dir,
      !!cursor,
      (r) => r.ck,
      (r) => r.id,
    )
  }
  const count = async (extra?: SQL) => {
    const [row] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(s.leads)
      .innerJoin(s.stageDefinitions, eq(s.stageDefinitions.id, s.leads.stageId))
      .leftJoin(s.leadSources, eq(s.leadSources.id, s.leads.sourceId))
      .where(and(where, extra))
    return row.n
  }

  // One after the other: these share the transaction's single connection.
  let page = await read(input.cursor ?? null)
  // A cursor from before a change can point past every row that is left: show the first page, not an empty one.
  if (!page.rows.length && input.cursor) page = await read(null)
  const total = await count()
  const top = page.rows[0]
  const offset =
    page.prevCursor && top
      ? await count(keysetPredicate(key, s.leads.id, { k: top.ck, id: top.id }, "prev" satisfies PageDirection, descending))
      : 0

  const perStage = await db
    .select({
      id: s.leads.stageId,
      n: sql<number>`count(*)::int`,
      due: sql<number>`(count(*) FILTER (WHERE ${dueCondition(input)}))::int`,
    })
    .from(s.leads)
    .innerJoin(s.stageDefinitions, eq(s.stageDefinitions.id, s.leads.stageId))
    .where(live)
    .groupBy(s.leads.stageId)
  const stages = await db
    .select({
      id: s.stageDefinitions.id,
      label: s.stageDefinitions.label,
      category: s.stageDefinitions.category,
      isActive: s.stageDefinitions.isActive,
    })
    .from(s.stageDefinitions)
    .where(and(eq(s.stageDefinitions.organisationId, input.organisationId), eq(s.stageDefinitions.leadType, "candidate")))
    .orderBy(asc(s.stageDefinitions.sortOrder), asc(s.stageDefinitions.id))
  const owners = await ownerNames(db, live)

  const inStage = new Map(perStage.map((x) => [x.id, x.n]))
  const inCategories = (list: readonly string[]) =>
    stages.filter((x) => list.includes(x.category)).reduce((sum, x) => sum + (inStage.get(x.id) ?? 0), 0)
  const counts: Record<CandidateView, number> = {
    all: perStage.reduce((sum, x) => sum + x.n, 0),
    due: perStage.reduce((sum, x) => sum + x.due, 0),
    active: inCategories(CATEGORIES.active),
    joined: inCategories(CATEGORIES.joined),
    closed: inCategories(CATEGORIES.closed),
  }

  // Someone searching for an archived candidate must be able to tell that the record exists.
  const archived = search
    ? await db
        .select(rowColumns)
        .from(s.leads)
        .innerJoin(s.stageDefinitions, eq(s.stageDefinitions.id, s.leads.stageId))
        .leftJoin(s.leadSources, eq(s.leadSources.id, s.leads.sourceId))
        .where(and(mine, isNotNull(s.leads.archivedAt), search))
        .orderBy(desc(s.leads.archivedAt), desc(s.leads.id))
        .limit(ARCHIVED_MATCH_LIMIT + 1)
    : []

  return {
    rows: page.rows.map(({ ck, ...r }) => {
      void ck
      return toRow(r)
    }),
    nextCursor: page.nextCursor,
    prevCursor: page.prevCursor,
    total,
    offset,
    counts,
    stages: stages.filter((x) => x.isActive || inStage.has(x.id)).map((x) => ({ ...x, count: inStage.get(x.id) ?? 0 })),
    owners,
    archived: archived.map(toRow),
  }
}

/** Positions and people already in use here, offered while typing: a position worded like the vacancy is what makes the two match. */
export async function candidateSuggestions(db: DbOrTx, scope: { organisationId: string; isDemo: boolean }) {
  const live = and(
    eq(s.leads.organisationId, scope.organisationId),
    eq(s.leads.leadType, "candidate"),
    eq(s.leads.isDemo, scope.isDemo),
    isNull(s.leads.archivedAt),
  )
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
  return { jobRoles: [...seen.values()], owners: await ownerNames(db, live) }
}
