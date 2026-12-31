import "server-only"
import { and, asc, desc, eq, isNotNull, isNull, sql, type SQL } from "drizzle-orm"
import type { PgColumn } from "drizzle-orm/pg-core"
import type { DbOrTx } from "@/db"
import * as s from "@/db/schema"
import type { Range } from "@/lib/dates"
import { followableCategories, type LeadType, type Platform, type StageCategory } from "@/lib/domain"
import { together } from "@/db/together"
import { castable, finishKeysetPage, keysetPredicate, parseDirCursor, queryDescending, type KeysetCursor, type PageDirection } from "@/lib/pagination"
import { UNASSIGNED, type LeadRow, type LeadSort, type LeadStage } from "./lead-view"
import { teamNames } from "./team"

/** The one list query behind Candidates, Employers, HR Services and the Ads pages. */
export const LEAD_PAGE_SIZE = 50
export const ARCHIVED_MATCH_LIMIT = 50
const NEWEST_KEY = /^\d{4}-\d\d-\d\d \d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d+$/
const isNewestCursor = ({ k, id }: KeysetCursor) =>
  NEWEST_KEY.test(k) && castable({ k: k.slice(0, 10), id }, "date") && castable({ k: k.slice(11), id }, "timestamptz")

export type LeadScope = { organisationId: string; isDemo: boolean }
export type LeadListInput<V extends string> = LeadScope & {
  today: string
  overdueIncludesOnHold: boolean
  search?: string
  view?: V
  stageId?: number | null
  owner?: string
  sort?: LeadSort
  /** Enquiry dates, when opened from a report of one period. */
  period?: Range | null
  /** One ad platform only (the Ads pages): the rows, the counts and the filters. */
  platform?: Platform
  cursor?: string | null
}

export type LeadListSpec<V extends string> = {
  type: LeadType
  /** What a row has besides the shared columns. */
  columns: Record<string, SQL | PgColumn>
  /** Views that mean "the stage is of one of these categories". "all" and "due" are always there. */
  categories: Partial<Record<V, StageCategory[]>>
  /** Views with a condition of their own. */
  conditions?: Partial<Record<V, SQL>>
  /** Where the next follow-up is kept, when not only on the lead. */
  followUp?: SQL
  /** Text columns searched besides the shared ones, and any other condition on the search pattern. */
  search: (SQL | PgColumn)[]
  searchAlso?: (like: string) => SQL
}

const inList = (values: readonly string[]) =>
  sql.join(
    values.map((v) => sql`${v}`),
    sql`, `,
  )

const mine = (type: LeadType, scope: LeadScope, platform?: Platform) =>
  and(
    eq(s.leads.organisationId, scope.organisationId),
    eq(s.leads.leadType, type),
    eq(s.leads.isDemo, scope.isDemo),
    platform ? eq(s.leads.platform, platform) : undefined,
  )
export const liveLeads = (type: LeadType, scope: LeadScope, platform?: Platform) =>
  and(mine(type, scope, platform), isNull(s.leads.archivedAt))

/**
 * Text matches anywhere in what the list shows, the e-mail and the CRM ID; four or more digits also match inside the phone number.
 * The columns are joined into one text (with a character nobody can type between them), so each record is compared once. A text index
 * would not help: PostgreSQL does not use one for LIKE on a table with row level security.
 */
function searchCondition(raw: string, spec: LeadListSpec<string>): SQL | undefined {
  const q = raw.trim().toLowerCase()
  if (!q) return undefined
  const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`
  const digits = /^\+?[0-9\s().\-/]+$/.test(q) ? q.replace(/\D/g, "").slice(-10) : ""
  const columns = [
    s.leads.name,
    s.leads.externalId,
    s.leads.email,
    s.leads.location,
    s.leads.assignedTo,
    s.leads.sourceRaw,
    ...spec.search,
  ]
  return sql`(${sql.join(
    [
      sql`lower(concat_ws(chr(1), ${sql.join(columns, sql`, `)})) LIKE ${like}`,
      sql`${s.leads.sourceId} IN (SELECT id FROM ${s.leadSources} WHERE lower(name) LIKE ${like})`,
      sql`${s.leads.stageId} IN (SELECT id FROM ${s.stageDefinitions} WHERE lower(label) LIKE ${like})`,
      ...(digits.length >= 4 ? [sql`regexp_replace(${s.leads.phone}, '[^0-9]', '', 'g') LIKE ${`%${digits}%`}`] : []),
      ...(spec.searchAlso ? [spec.searchAlso(like)] : []),
    ],
    sql` OR `,
  )})`
}

const SUGGESTIONS_TTL_MS = 60_000
const SUGGESTIONS_MAX = 200
/**
 * The words offered while typing are the same for everyone in the organisation, and finding them reads every record of the type.
 * Kept for a minute: a word used for the first time is offered a little later. Only finished reads are kept, per organisation.
 */
export function remembered<T>(read: (db: DbOrTx, scope: LeadScope) => Promise<T>) {
  const kept = new Map<string, { value: T; until: number }>()
  return async (db: DbOrTx, scope: LeadScope): Promise<T> => {
    const key = `${scope.organisationId}|${scope.isDemo}`
    const hit = kept.get(key)
    if (hit && hit.until > Date.now()) return hit.value
    const value = await read(db, scope)
    kept.delete(key)
    kept.set(key, { value, until: Date.now() + SUGGESTIONS_TTL_MS })
    if (kept.size > SUGGESTIONS_MAX) kept.delete(kept.keys().next().value!)
    return value
  }
}

/** The words are kept, the people are not: someone added a moment ago must be there to assign to. */
export const withTeam =
  <T>(words: (db: DbOrTx, scope: LeadScope) => Promise<T>) =>
  async (db: DbOrTx, scope: LeadScope) => ({ ...(await words(db, scope)), team: await teamNames(db, scope.organisationId) })

const NOTHING = sql<Record<string, never>>`SELECT WHERE false`

/** One page of records with the counts of every view, read by plain queries (the reporting engine loads the whole history). */
export async function leadList<V extends string, R extends LeadRow>(db: DbOrTx, spec: LeadListSpec<V>, input: LeadListInput<V>) {
  const category = s.stageDefinitions.category
  const planned = spec.followUp ?? sql`${s.leads.nextFollowUpDate}`
  // Won and lost records have nothing left to follow up, whatever date an older import left on them.
  const followUp = sql<string | null>`CASE WHEN ${category} IN ('won', 'lost') THEN NULL ELSE ${planned} END`
  const due = sql`(${category} IN (${inList(followableCategories(input.overdueIncludesOnHold))}) AND ${planned} <= ${input.today}::date)`
  const conditions = { due, ...spec.conditions } as Record<string, SQL>
  /**
   * What the list is ordered by, as one text value compared byte by byte so that it can be a paging cursor. "Newest" is the
   * enquiry date and then the moment it was added: a record just saved is on top of today's others.
   */
  const { key, descending } = {
    newest: {
      key: sql<string>`(${s.leads.enquiryDate}::text || ' ' || to_char(${s.leads.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS.US')) COLLATE "C"`,
      descending: true,
    },
    followup: { key: sql<string>`coalesce((${followUp})::text, '9999-12-31') COLLATE "C"`, descending: false },
    name: { key: sql<string>`lower(${s.leads.name}) COLLATE "C"`, descending: false },
  }[input.sort ?? "newest"]
  const columns = {
    id: s.leads.id,
    externalId: s.leads.externalId,
    name: s.leads.name,
    phone: s.leads.phone,
    location: s.leads.location,
    assignedTo: s.leads.assignedTo,
    enquiryDate: s.leads.enquiryDate,
    stageId: s.leads.stageId,
    stage: s.stageDefinitions.label,
    stageCategory: category,
    nextFollowUp: followUp,
    updatedAt: s.leads.updatedAt,
    ...spec.columns,
  }

  const all = mine(spec.type, input, input.platform)
  const live = and(all, isNull(s.leads.archivedAt))
  const view = input.view ?? "all"
  const categories = spec.categories[view as V]
  const search = searchCondition(input.search ?? "", spec)
  const inPeriod = input.period ? sql`${s.leads.enquiryDate} BETWEEN ${input.period.from}::date AND ${input.period.to}::date` : undefined
  const where = and(
    live,
    search,
    categories ? sql`${category} IN (${inList(categories)})` : conditions[view],
    input.stageId ? eq(s.leads.stageId, input.stageId) : undefined,
    input.owner === UNASSIGNED
      ? sql`coalesce(trim(${s.leads.assignedTo}), '') = ''`
      : input.owner
        ? eq(s.leads.assignedTo, input.owner)
        : undefined,
    inPeriod,
  )
  /** Before or after a cursor. "Newest" compares the columns of leads_org_newest_idx, in the order of its key above. */
  const newest = (input.sort ?? "newest") === "newest"
  const beyond = (c: KeysetCursor | null, dir: PageDirection) =>
    c && newest
      ? sql`(${s.leads.enquiryDate}, ${s.leads.createdAt}, ${s.leads.id}) ${sql.raw(dir === "next" ? "<" : ">")} (${c.k.slice(0, 10)}::date, ${c.k.slice(11)}::timestamp AT TIME ZONE 'UTC', ${c.id}::uuid)`
      : keysetPredicate(key, s.leads.id, c, dir, descending)
  const select = (fields: typeof columns & { ck?: SQL<string>; n?: SQL.Aliased<number> }) =>
    db
      .select(fields)
      .from(s.leads)
      .innerJoin(s.stageDefinitions, eq(s.stageDefinitions.id, s.leads.stageId))
      .leftJoin(s.leadSources, eq(s.leadSources.id, s.leads.sourceId))
  const toRow = (row: Record<string, unknown>) => {
    const { updatedAt, ck, n, ...rest } = row
    void [ck, n]
    return { ...rest, version: (updatedAt as Date).toISOString() } as unknown as R
  }

  const pageAt = (raw: string | null) => {
    const parsed = parseDirCursor(raw)
    // A cursor of another order (or a changed one) starts at the first page.
    const { dir, cursor } = newest && parsed.cursor && !isNewestCursor(parsed.cursor) ? parseDirCursor(null) : parsed
    const back = queryDescending(descending, dir)
    const order = [...(newest ? [s.leads.enquiryDate, s.leads.createdAt] : [key]), s.leads.id].map((c) => (back ? desc(c) : asc(c)))
    const matching = and(where, beyond(cursor, dir))
    // A search compares every record, so the first page counts the matches while it finds its own rows instead of comparing them all again.
    const counts = !!search && !cursor
    const found = db
      .select({ id: s.leads.id, n: sql<number>`count(*) OVER ()`.as("n") })
      .from(s.leads)
      .innerJoin(s.stageDefinitions, eq(s.stageDefinitions.id, s.leads.stageId))
      .where(matching)
      .orderBy(...order)
      .limit(LEAD_PAGE_SIZE + 1)
      .as("found")
    const read = counts
      ? select({ ...columns, ck: key, n: found.n }).innerJoin(found, eq(found.id, s.leads.id)).orderBy(...order)
      : select({ ...columns, ck: key })
          .where(matching)
          .orderBy(...order)
          .limit(LEAD_PAGE_SIZE + 1)
    type Found = Record<string, unknown> & { ck: string; id: string }
    const of = (found: Record<string, unknown>[]) =>
      finishKeysetPage(
        found as Found[],
        LEAD_PAGE_SIZE,
        dir,
        !!cursor,
        (r) => r.ck,
        (r) => r.id,
      )
    return { read, of, counts }
  }
  const count = (extra?: SQL) =>
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(s.leads)
      .innerJoin(s.stageDefinitions, eq(s.stageDefinitions.id, s.leads.stageId))
      .leftJoin(s.leadSources, eq(s.leadSources.id, s.leads.sourceId))
      .where(and(where, extra))

  const filtered = view !== "all" || search || input.stageId || input.owner || input.period

  // Per stage and person: the counts of every view, and the names on the records for the filter (older imports can hold people who are not
  // in the team). One read of all records instead of one for each. The counts are of the dates the list shows; the names are everyone's.
  const counting = (c?: SQL) => and(inPeriod, c)
  const perStageRows = db
    .select({
      id: s.leads.stageId,
      owner: s.leads.assignedTo,
      all: inPeriod ? sql<number>`count(*) FILTER (WHERE ${inPeriod})` : sql<number>`count(*)`,
      ...(Object.fromEntries(Object.entries(conditions).map(([k, c]) => [k, sql<number>`count(*) FILTER (WHERE ${counting(c)})`])) as Record<
        string,
        SQL<number>
      >),
    })
    .from(s.leads)
    .innerJoin(s.stageDefinitions, eq(s.stageDefinitions.id, s.leads.stageId))
    .where(live)
    .groupBy(s.leads.stageId, s.leads.assignedTo)
  const stageRows = db
    .select({
      id: s.stageDefinitions.id,
      key: s.stageDefinitions.key,
      label: s.stageDefinitions.label,
      category,
      rank: s.stageDefinitions.rank,
      isActive: s.stageDefinitions.isActive,
    })
    .from(s.stageDefinitions)
    .where(and(eq(s.stageDefinitions.organisationId, input.organisationId), eq(s.stageDefinitions.leadType, spec.type)))
    .orderBy(asc(s.stageDefinitions.sortOrder), asc(s.stageDefinitions.id))
  // Someone searching for an archived record must be able to tell that it exists.
  const archivedRows = search
    ? select(columns)
        .where(and(all, isNotNull(s.leads.archivedAt), search))
        .orderBy(desc(s.leads.archivedAt), desc(s.leads.id))
        .limit(ARCHIVED_MATCH_LIMIT + 1)
    : NOTHING
  const asked = pageAt(input.cursor ?? null)
  const [rows, perStage, stages, counted, archived] = await together(
    db,
    asked.read,
    perStageRows,
    stageRows,
    filtered && !asked.counts ? count() : NOTHING,
    archivedRows,
  )
  let page = asked.of(rows)
  // A cursor from before a change can point past every row that is left: show the first page, not an empty one.
  if (!page.rows.length && input.cursor) {
    const first = pageAt(null)
    page = first.of(await first.read)
  }
  const top = page.rows[0]
  const [before] = page.prevCursor && top ? await count(beyond({ k: top.ck, id: top.id }, "prev")) : []
  const owners = [...new Set(perStage.map((x) => x.owner?.trim() ?? ""))].filter(Boolean).sort((a, b) => a.localeCompare(b))

  const inStage = new Map<number, number>()
  for (const x of perStage) inStage.set(x.id, (inStage.get(x.id) ?? 0) + x.all)
  const counts = Object.fromEntries([
    ...["all", ...Object.keys(conditions)].map((k) => [k, perStage.reduce((sum, x) => sum + Number((x as Record<string, unknown>)[k]), 0)]),
    ...Object.entries<StageCategory[]>(spec.categories as Record<string, StageCategory[]>).map(([k, list]) => [
      k,
      stages.filter((x) => (list as string[]).includes(x.category)).reduce((sum, x) => sum + (inStage.get(x.id) ?? 0), 0),
    ]),
  ]) as Record<V, number>

  const total = asked.counts ? Number((rows[0] as { n?: number } | undefined)?.n ?? 0) : ((counted as { n: number }[])[0]?.n ?? counts["all" as V])

  return {
    rows: page.rows.map(toRow),
    nextCursor: page.nextCursor,
    prevCursor: page.prevCursor,
    total,
    offset: before?.n ?? 0,
    counts,
    /** The stage categories behind each view that is one. */
    categories: spec.categories as Partial<Record<string, StageCategory[]>>,
    stages: stages.filter((x) => x.isActive || inStage.has(x.id)).map((x): LeadStage => ({ ...x, count: inStage.get(x.id) ?? 0 })),
    owners,
    archived: archived.map(toRow),
  }
}
