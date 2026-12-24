import "server-only"
import { and, asc, desc, eq, isNotNull, isNull, sql, type SQL } from "drizzle-orm"
import type { DbOrTx } from "@/db"
import * as s from "@/db/schema"
import { featureSchemaStatus } from "@/db/schema-requirements"
import type { Range } from "@/lib/dates"
import { followableCategories, type StageCategory } from "@/lib/domain"
import { finishKeysetPage, keysetPredicate, parseDirCursor, queryDescending, type PageDirection } from "@/lib/pagination"
import { UNASSIGNED, type EmployerRow, type EmployerSort, type EmployerView } from "@/lib/recruitment/employer-view"

/** The Employers list. Same shape and rules as the Candidates list (candidate-list.ts), plus what each employer is hiring for. */
export const EMPLOYER_PAGE_SIZE = 50
export const ARCHIVED_MATCH_LIMIT = 50

export type EmployerListInput = {
  organisationId: string
  isDemo: boolean
  today: string
  overdueIncludesOnHold: boolean
  search?: string
  view?: EmployerView
  stageId?: number | null
  owner?: string
  sort?: EmployerSort
  /** Enquiry dates, when opened from a report of one period. */
  period?: Range | null
  cursor?: string | null
}

const CATEGORIES: Record<"active" | "placed" | "closed", StageCategory[]> = {
  active: ["open", "on_hold"],
  placed: ["won"],
  closed: ["lost"],
}

const inList = (values: readonly string[]) =>
  sql.join(
    values.map((v) => sql`${v}`),
    sql`, `,
  )

/** Placed and closed employers have nothing left to follow up, whatever date an older import left on them. */
const followUp = sql<
  string | null
>`CASE WHEN ${s.stageDefinitions.category} IN ('won', 'lost') THEN NULL ELSE ${s.leads.nextFollowUpDate} END`

const dueCondition = (x: Pick<EmployerListInput, "today" | "overdueIncludesOnHold">) =>
  sql`(${s.stageDefinitions.category} IN (${inList(followableCategories(x.overdueIncludesOnHold))}) AND ${s.leads.nextFollowUpDate} <= ${x.today}::date)`

/** Kept with the extra columns (employer-view.ts); an imported header may be spelled in any case. */
const industry = sql<
  string | null
>`(SELECT nullif(trim(x.value), '') FROM jsonb_each_text(${s.leads.extra}) x WHERE lower(trim(x.key)) = 'industry' LIMIT 1)`

const openVacancies = sql`FROM ${s.vacancies} v WHERE v.employer_lead_id = ${s.leads.id} AND v.status = 'open'`

/** Text matches anywhere in what the list shows, open vacancy titles, the e-mail and the CRM ID; four or more digits also match inside the phone number. */
function searchCondition(raw: string, withVacancies: boolean): SQL | undefined {
  const q = raw.trim().toLowerCase()
  if (!q) return undefined
  const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`
  const digits = /^\+?[0-9\s().\-/]+$/.test(q) ? q.replace(/\D/g, "").slice(-10) : ""
  const columns = [
    s.leads.name,
    s.leads.externalId,
    s.leads.contactPerson,
    s.leads.email,
    s.leads.location,
    s.leads.assignedTo,
    s.leads.sourceRaw,
    s.leadSources.name,
    s.stageDefinitions.label,
    industry,
  ]
  return sql`(${sql.join(
    [
      ...columns.map((c) => sql`lower(${c}) LIKE ${like}`),
      ...(digits.length >= 4 ? [sql`regexp_replace(${s.leads.phone}, '[^0-9]', '', 'g') LIKE ${`%${digits}%`}`] : []),
      ...(withVacancies ? [sql`EXISTS (SELECT 1 ${openVacancies} AND lower(v.title) LIKE ${like})`] : []),
    ],
    sql` OR `,
  )})`
}

/**
 * What the list is ordered by, as one text value compared byte by byte so that it can be a paging cursor. "Newest" is the
 * enquiry date and then the moment it was added: an employer just saved is on top of today's others.
 */
const SORT: Record<EmployerSort, { key: SQL<string>; descending: boolean }> = {
  newest: {
    key: sql<string>`(${s.leads.enquiryDate}::text || ' ' || to_char(${s.leads.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS.US')) COLLATE "C"`,
    descending: true,
  },
  followup: { key: sql<string>`coalesce((${followUp})::text, '9999-12-31') COLLATE "C"`, descending: false },
  name: { key: sql<string>`lower(${s.leads.name}) COLLATE "C"`, descending: false },
}

/** The vacancies tables may still be missing or not granted (schema-requirements.ts): the list then works without them. */
const rowColumns = (withVacancies: boolean) => ({
  id: s.leads.id,
  externalId: s.leads.externalId,
  name: s.leads.name,
  contactPerson: s.leads.contactPerson,
  phone: s.leads.phone,
  email: s.leads.email,
  location: s.leads.location,
  industry,
  assignedTo: s.leads.assignedTo,
  enquiryDate: s.leads.enquiryDate,
  positionsRequired: s.leads.positionsRequired,
  openVacancies: withVacancies ? sql<number>`(SELECT count(*)::int ${openVacancies})` : sql<number>`0`,
  openPositions: withVacancies ? sql<number>`(SELECT coalesce(sum(v.positions), 0)::int ${openVacancies})` : sql<number>`0`,
  topVacancy: withVacancies
    ? sql<string | null>`(SELECT v.title ${openVacancies} ORDER BY v.opened_date DESC, v.created_at DESC, v.id LIMIT 1)`
    : sql<string | null>`NULL`,
  stageId: s.leads.stageId,
  stage: s.stageDefinitions.label,
  stageCategory: s.stageDefinitions.category,
  nextFollowUp: followUp,
  updatedAt: s.leads.updatedAt,
})
type Selected = Omit<EmployerRow, "version"> & { updatedAt: Date }
const toRow = ({ updatedAt, ...r }: Selected): EmployerRow => ({ ...r, version: updatedAt.toISOString() })

/** One page of employers with the counts of every view, read by plain queries (the reporting engine loads the whole history). */
export async function employerList(db: DbOrTx, input: EmployerListInput) {
  const withVacancies = (await featureSchemaStatus(db)).vacancies === "ready"
  const columns = rowColumns(withVacancies)
  const hiring = withVacancies ? sql`EXISTS (SELECT 1 ${openVacancies})` : sql`false`
  const mine = and(eq(s.leads.organisationId, input.organisationId), eq(s.leads.leadType, "employer"), eq(s.leads.isDemo, input.isDemo))
  const live = and(mine, isNull(s.leads.archivedAt))
  const view = input.view ?? "all"
  const search = searchCondition(input.search ?? "", withVacancies)
  const inView = () => {
    if (view === "all") return undefined
    if (view === "due") return dueCondition(input)
    if (view === "hiring") return hiring
    return sql`${s.stageDefinitions.category} IN (${inList(CATEGORIES[view])})`
  }
  const where = and(
    live,
    search,
    inView(),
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
      .select({ ...columns, ck: key })
      .from(s.leads)
      .innerJoin(s.stageDefinitions, eq(s.stageDefinitions.id, s.leads.stageId))
      .leftJoin(s.leadSources, eq(s.leadSources.id, s.leads.sourceId))
      .where(and(where, keysetPredicate(key, s.leads.id, cursor, dir, descending)))
      .orderBy(back ? desc(key) : asc(key), back ? desc(s.leads.id) : asc(s.leads.id))
      .limit(EMPLOYER_PAGE_SIZE + 1)
    return finishKeysetPage(
      found,
      EMPLOYER_PAGE_SIZE,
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
      hiring: sql<number>`(count(*) FILTER (WHERE ${hiring}))::int`,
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
    .where(and(eq(s.stageDefinitions.organisationId, input.organisationId), eq(s.stageDefinitions.leadType, "employer")))
    .orderBy(asc(s.stageDefinitions.sortOrder), asc(s.stageDefinitions.id))
  const owners = await db
    .selectDistinct({ name: s.leads.assignedTo })
    .from(s.leads)
    .where(and(live, isNotNull(s.leads.assignedTo)))
    .orderBy(asc(s.leads.assignedTo))

  const inStage = new Map(perStage.map((x) => [x.id, x.n]))
  const inCategories = (list: readonly string[]) =>
    stages.filter((x) => list.includes(x.category)).reduce((sum, x) => sum + (inStage.get(x.id) ?? 0), 0)
  const counts: Record<EmployerView, number> = {
    all: perStage.reduce((sum, x) => sum + x.n, 0),
    due: perStage.reduce((sum, x) => sum + x.due, 0),
    hiring: perStage.reduce((sum, x) => sum + x.hiring, 0),
    active: inCategories(CATEGORIES.active),
    placed: inCategories(CATEGORIES.placed),
    closed: inCategories(CATEGORIES.closed),
  }

  // Someone searching for an archived employer must be able to tell that the record exists.
  const archived = search
    ? await db
        .select(columns)
        .from(s.leads)
        .innerJoin(s.stageDefinitions, eq(s.stageDefinitions.id, s.leads.stageId))
        .leftJoin(s.leadSources, eq(s.leadSources.id, s.leads.sourceId))
        .where(and(mine, isNotNull(s.leads.archivedAt), search))
        .orderBy(desc(s.leads.archivedAt), desc(s.leads.id))
        .limit(ARCHIVED_MATCH_LIMIT + 1)
    : []

  return {
    /** False until the vacancies tables exist: nothing about vacancies is offered then. */
    withVacancies,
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
    owners: owners.map((x) => x.name!).filter((x) => x.trim()),
    archived: archived.map(toRow),
  }
}

/** Industries and assigned people already in use, offered while typing. */
export async function employerSuggestions(db: DbOrTx, scope: { organisationId: string; isDemo: boolean }) {
  const live = and(
    eq(s.leads.organisationId, scope.organisationId),
    eq(s.leads.leadType, "employer"),
    eq(s.leads.isDemo, scope.isDemo),
    isNull(s.leads.archivedAt),
  )
  const industries = await db.selectDistinct({ name: industry }).from(s.leads).where(live).orderBy(industry).limit(100)
  const owners = await db.selectDistinct({ name: s.leads.assignedTo }).from(s.leads).where(live).orderBy(asc(s.leads.assignedTo)).limit(200)
  const names = (rows: { name: string | null }[]) => rows.flatMap((x) => (x.name?.trim() ? [x.name.trim()] : []))
  return { industries: names(industries), owners: names(owners) }
}
