/** Loads committed business data into the reporting engine. One query set per request. */
import { eq, sql, type SQL } from "drizzle-orm"
import { rowsOf } from "@/db/rows"
import { serverEnv } from "@/config/server"
import { getDb, type DbOrTx } from "@/db"
import { getCurrentOrgId } from "@/db/rls"
import * as s from "@/db/schema"
import { vacanciesReady } from "@/db/schema-requirements"
import { today as todayFn } from "@/lib/dates"
import type { EventSource, IncomeStatus, IncomeType, LeadType, Platform, StageCategory } from "@/lib/domain"
import { getDataMode, getSettings } from "@/lib/settings"
import type { AppSettings } from "@/lib/config/defaults"
import { MisEngine, type EngineSettings, type REvent, type RLead } from "./engine"
import type { ConsultantBudgetInput } from "./client"

export type LoadEngineOptions = {
  today?: string
  settings?: AppSettings
  dataMode?: "live" | "demo"
  /** Ads pages: only this platform's leads (and their history); money is never loaded. */
  platform?: Platform
  /**
   * Lead pages: only these lead types (with their stage history and HR fields). Every engine call such a page makes is
   * filtered by lead type, so the figures are identical to a full load (tests/reporting-equivalence.test.ts).
   */
  leadTypes?: readonly LeadType[]
  /** false = skip income, payments and targets (pages that show no money). Default true. */
  money?: boolean
  /**
   * Bound the loaded data to a reporting period. Only leads whose enquiry date falls in the range, or that have stage
   * events in the range, are loaded (with all of those leads' events). Income, payments and targets are still loaded in
   * full because outstanding-balance calculations need every entry and every payment up to the report date.
   *
   * Safe for period-based KPIs (enquiries, reached stages, collected income). Not safe for snapshot functions
   * (openLeads, stageDistribution, followUpsOverdue) which need every lead. Callers must not use those when dateRange
   * is set. Used by the dashboard when the "Charts and analysis" widget is hidden.
   */
  dateRange?: { from: string; to: string }
  /**
   * Reuse the loaded history across requests for this caller: `organisation|roles` (see `engineCacheScope`).
   * Every request still runs a cheap fingerprint query inside its own RLS transaction; the stored rows are used only when
   * nothing in any reporting table changed since they were read. Omit it to always read afresh.
   */
  cacheScope?: string
}

type BatchRow = {
  stages: (typeof s.stageDefinitions.$inferSelect)[]
  /** `at`: when the lead was added, in microseconds. */
  leadRows: (typeof s.leads.$inferSelect & { at: number })[]
  hrRows: (typeof s.hrServiceLeads.$inferSelect)[]
  sources: (typeof s.leadSources.$inferSelect)[]
  /** Lead id → its events, each "id,stage,source,date,observed from": a sixth of the size of one object per event. */
  events: Record<string, string> | null
  income: (typeof s.incomeEntries.$inferSelect)[]
  payments: (typeof s.incomePayments.$inferSelect)[]
  targets: (typeof s.targets.$inferSelect)[]
  fx: (typeof s.exchangeRates.$inferSelect)[]
  lastImportDate: string | null
  /** Latest enquiry, income or payment date; the history has its own, per group. */
  latestDate: string | null
  /** Group → latest date in the history of its leads (archived ones too). */
  latestEvents: Record<string, string> | null
  baselineEvents: number
  /** Table and group → its fingerprint (see "Groups" below). */
  marks: Record<string, string> | null
  imports: { dataType: string; reportingDate: string; committedAt: string }[]
  /** The groups this batch holds the leads and history of; null = all of them. */
  changed: number[] | null
  /** Fingerprint of exactly the rows this batch was read from. */
  fp: string
}

/*
 * Reporting-history cache. The full history (every lead and stage event of the organisation) is ~3.6 MB / ~350 ms for 6,000
 * leads and was read again on every report page, search and paging click. The engine built from it is now kept per organisation, role
 * and load variant, shared by everyone with that role, and reused only while the data fingerprint below is unchanged.
 *
 * Fingerprint: per table, the visible row count and the sum of the row versions (xmin). Any insert, update or delete gives
 * the changed row a new xmin or changes the count, so the fingerprint changes and the next request reads afresh. It is
 * taken inside the caller's RLS transaction (only this organisation's rows) and BEFORE the data, so a write racing with a
 * read can only make the stored copy newer than its fingerprint (the next request re-reads), never older.
 * Stage events, by far the largest table, are left out: whatever writes one also writes its lead or its import batch
 * (tests/engine-data-cache.test.ts lists the writers).
 *
 * Groups: reading everything again after each saved lead took 4 s at 67,000 leads. Leads fall into 256 groups by the first byte of their id,
 * and each group has a fingerprint of its own (its leads, HR rows and vacancies). When the data changed, one statement compares those with
 * the stored ones and answers with the leads and history of the changed groups only; the rest of the stored engine is used again. Small
 * tables are read in full as before. A change of stages, sources or imports (which can touch any lead's history) reads everything.
 *
 * An engine is never changed after it is built, so requests can share it; its date and settings are part of the key. Bounded: at most
 * ENGINE_DATA_MAX entries, each dropped when nobody used it for ENGINE_DATA_TTL_MS, and read in full again after ENGINE_DATA_MAX_AGE_MS.
 * Off switch: MIS_ENGINE_CACHE=off.
 */
const REPORT_TABLES = [
  "stage_definitions",
  "leads",
  "hr_service_leads",
  "lead_sources",
  "lead_stage_events",
  "income_entries",
  "income_payments",
  "targets",
  "exchange_rates",
  "import_batches",
  "vacancies",
] as const
/** The vacancies table can still be missing or not granted (schema-requirements.ts): everything else is then read without it. */
const tablesOf = async (db: DbOrTx) => {
  const ready = await vacanciesReady(db)
  return REPORT_TABLES.filter((t) => ready || t !== "vacancies")
}
type ReportTables = Awaited<ReturnType<typeof tablesOf>>
const ENGINE_DATA_TTL_MS = 30 * 60_000
const ENGINE_DATA_MAX = 8
const ENGINE_DATA_MAX_AGE_MS = 6 * 60 * 60_000
/** What a full load keeps beside the engine, to read only the changed groups next time. `at` goes with `engine.leads`. */
type Parts = { marks: Record<string, string>; latestEvents: Record<string, string>; at: number[] }
type Loaded = { fp: string; engine: MisEngine; parts?: Parts }
type Stored = { fingerprint: string; engine: MisEngine; parts?: Parts; expires: number; born: number }
const engineData = new Map<string, Stored>()

const groupOf = (leadId: string) => parseInt(leadId.slice(0, 2), 16)
const groupSql = (id: SQL) => sql`get_byte(uuid_send(${id}), 0)`
/** The tables whose changes are found per group, with the lead each row belongs to. */
const GROUPED: Partial<Record<ReportTables[number], SQL>> = { leads: sql`id`, hr_service_leads: sql`lead_id`, vacancies: sql`employer_lead_id` }
/** A change here can alter any lead or its history. */
const READ_ALL: readonly ReportTables[number][] = ["stage_definitions", "lead_sources", "import_batches"]
/** Both fingerprints are the same for the tables that ask for a full read. */
function onlyGroupsChanged(tables: ReportTables, before: string, now: string) {
  const [a, b] = [before.split("|"), now.split("|")]
  const listed = tables.filter((t) => t !== "lead_stage_events")
  return a.length === listed.length && b.length === listed.length && listed.every((t, i) => !READ_ALL.includes(t) || a[i] === b[i])
}

/** Cache scope: what a caller can read of the reporting tables depends on the organisation and on both roles (RLS), never on the user. */
export const engineCacheScope = (organisationId: string, orgRole: string, platformRole: string) => [organisationId, orgRole, platformRole].join("|")

/**
 * Only this organisation's rows. RLS already guarantees that; repeating it as a plain comparison lets PostgreSQL drop other
 * organisations' rows before it runs the policy functions, which verify the signed identity token again for EVERY row.
 */
function ownRows() {
  const org = getCurrentOrgId()
  return org ? sql`WHERE organisation_id = ${org}::uuid` : sql``
}

const fingerprintSql = (tables: ReportTables, from: (table: string) => SQL) =>
  sql`concat_ws('|', ${sql.join(
    tables.filter((t) => t !== "lead_stage_events").map((t) => sql`(SELECT count(*) || ':' || coalesce(sum(row_version::text::bigint), 0) FROM ${from(t)})`),
    sql`, `,
  )})`

export async function reportDataFingerprint(db: DbOrTx): Promise<string> {
  const tables = await tablesOf(db)
  const res = await db.execute(
    sql`SELECT ${fingerprintSql(tables, (t) => sql`(SELECT xmin AS row_version FROM ${sql.identifier(t)} ${ownRows()}) r`)} AS fp`,
  )
  const row = rowsOf(res)[0] as { fp: string }
  return String(row.fp)
}

/** `changes`: reads what changed since a stored full load; null when that is not possible. */
async function cachedEngine(
  db: DbOrTx,
  key: string | null,
  read: () => Promise<Loaded>,
  changes: (since: Stored, now: string) => Promise<Loaded | null>,
): Promise<MisEngine> {
  if (!key || serverEnv.MIS_ENGINE_CACHE === "off") return (await read()).engine
  const now = Date.now()
  const log = (what: string) => serverEnv.MIS_QUERY_LOG === "1" && console.log(`[engine-cache] ${what}`)
  const keep = (value: Stored) => {
    engineData.delete(key)
    engineData.set(key, value) // most recently used last
    while (engineData.size > ENGINE_DATA_MAX) engineData.delete(engineData.keys().next().value!)
    return value.engine
  }
  const hit = engineData.get(key)
  // The fingerprint reads every row once; without a usable stored copy there is nothing to compare, and the batch brings its own.
  if (hit && hit.expires > now) {
    const expires = Math.min(now + ENGINE_DATA_TTL_MS, hit.born + ENGINE_DATA_MAX_AGE_MS)
    const fingerprint = await reportDataFingerprint(db)
    if (hit.fingerprint === fingerprint) {
      log("hit")
      return keep({ ...hit, expires })
    }
    const fresh = hit.parts && (await changes(hit, fingerprint))
    if (fresh) {
      log("changes")
      return keep({ fingerprint: fresh.fp, engine: fresh.engine, parts: fresh.parts, expires, born: hit.born })
    }
  }
  engineData.delete(key)
  log("miss")
  const { fp, engine, parts } = await read()
  return keep({ fingerprint: fp, engine, parts, expires: now + ENGINE_DATA_TTL_MS, born: now })
}

/** Tests only. */
export function clearEngineDataCache() {
  engineData.clear()
}

export async function loadEngine(db: DbOrTx = getDb(), opts: LoadEngineOptions = {}) {
  // Callers that already read the settings pass them in: two fewer queries before the main batch.
  // Sequential, not Promise.all: production pool max is 1 and both reads share the caller's
  // transaction connection, so parallel issue only queues/pipelines on that one socket.
  const settings = opts.settings ?? (await getSettings(db))
  // dataMode lives in the settings just read; an explicit opts.dataMode still wins (exports).
  const dataMode = opts.dataMode ?? settings.dataMode
  // Demo data stays visible in the isolated demo environment; live reports always select explicitly non-demo rows.
  const demoFlag = dataMode === "demo"
  const today = opts.today ?? todayFn(settings.timeZone)
  const engineSettings: EngineSettings = {
    baseCurrency: settings.baseCurrency,
    currencies: settings.currencies,
    overdueIncludesOnHold: settings.overdueIncludesOnHold,
    weekStartDay: settings.weekStartDay,
    fyStartMonth: settings.fyStartMonth,
  }
  const keyOf = (...load: unknown[]) => (opts.cacheScope ? `${opts.cacheScope}\n${JSON.stringify([demoFlag, ...load, today, engineSettings])}` : null)
  // The unrestricted load holds everything a lead-type or no-money load holds: while one is stored it is used, and kept up to date, instead.
  const fullKey = keyOf(null, null, true, null)
  const useFull = !opts.platform && !opts.dateRange && (engineData.get(fullKey ?? "")?.expires ?? 0) > Date.now()
  // Batch all 10 reporting reads into a single SQL round trip inside the caller's RLS transaction. Rows come in insertion
  // order (created_at, id): lists with ties (e.g. the employer top 10) no longer depend on which index the planner picks.
  const scope = opts.platform ?? null
  const types = opts.leadTypes?.length && !useFull ? opts.leadTypes : null
  const loadMoney = (opts.money !== false || useFull) && scope === null
  // The lead set every lead-bound read is restricted to, so stage events and HR rows of unrelated leads are never sent.
  const baseLeads = sql`is_demo = ${demoFlag} AND archived_at IS NULL${scope ? sql` AND platform = ${scope}` : sql``}`
  // dateRange: only leads whose enquiry date falls in the period, or that have stage events in the period, are loaded.
  // All of those leads' events are kept so first-reach calculations stay correct.
  const dateFilter = opts.dateRange
    ? sql` AND (enquiry_date BETWEEN ${opts.dateRange.from} AND ${opts.dateRange.to} OR id IN (SELECT lead_id FROM r_lead_stage_events WHERE in_range))`
    : sql``
  const leadWhere = types
    ? sql`${baseLeads} AND lead_type IN (${sql.join(
        types.map((t) => sql`${t}`),
        sql`, `,
      )})${dateFilter}`
    : sql`${baseLeads}${dateFilter}`
  // Stage events: a full load keeps every event (the untyped data-quality note counts them all, as before). A scoped load
  // only needs the selected leads' events, plus the baseline count over the same set the original code counted.
  // Archived (and other-mode) leads' history never counts, even in a full load: their events used to leak
  // into the untyped data-quality note. A scoped load restricts further to the selected leads.
  const eventsWhere =
    scope || types || opts.dateRange
      ? sql`WHERE lead_id IN (SELECT id FROM r_leads WHERE ${leadWhere})`
      : sql`WHERE lead_id IN (SELECT id FROM r_leads WHERE ${baseLeads})`
  // Baseline count uses baseLeads (no lead_type filter, matching the original behaviour for scoped loads) plus the date filter when dateRange is set.
  const baselineLeads = opts.dateRange
    ? sql`${baseLeads} AND enquiry_date BETWEEN ${opts.dateRange.from} AND ${opts.dateRange.to}`
    : baseLeads
  const baselineWhere = sql`AND lead_id IN (SELECT id FROM r_leads WHERE ${baselineLeads})`
  const variant = keyOf(scope, types, loadMoney, opts.dateRange ?? null)
  const isFull = variant === fullKey
  const tables = await tablesOf(db)
  // What an employer needs is what their vacancies add up to; the number on the record only counts while there is none.
  const withVacancies = tables.includes("vacancies")
  const positions = withVacancies ? sql`coalesce(vacancy_positions, positions_required)` : sql`positions_required`
  const ofVacancies = withVacancies
    ? sql`LEFT JOIN (SELECT employer_lead_id, sum(positions)::int AS vacancy_positions FROM r_vacancies GROUP BY employer_lead_id) v ON v.employer_lead_id = id`
    : sql``
  // One row per lead, not per event: everything below then goes through a seventh of the rows. Put in order by buildEngine.
  const events = (since: boolean) => sql`r_lead_stage_events AS MATERIALIZED (
      SELECT lead_id, string_agg(concat_ws(',', id, stage_id, event_source, event_date, observed_from), ';') AS list, max(event_date) AS last_date,
             count(*) FILTER (WHERE event_source = 'baseline') AS baselines
             ${opts.dateRange ? sql`, bool_or(event_date BETWEEN ${opts.dateRange.from} AND ${opts.dateRange.to}) AS in_range` : sql``}
      FROM lead_stage_events ${ownRows()}${since ? sql` ${getCurrentOrgId() ? sql`AND` : sql`WHERE`} lead_id IN (SELECT id FROM r_leads)` : sql``} GROUP BY lead_id)`
  const grouped = tables.flatMap((t) => (GROUPED[t] ? [{ t, from: t === "leads" ? sql`r_ids` : sql.identifier(`r_${t}`), group: groupSql(GROUPED[t]) }] : []))
  const marks = sql`r_marks AS MATERIALIZED (${sql.join(
    grouped.map(({ t, from, group }) => sql`SELECT ${t}::text || ':' || ${group} AS key, ${group} AS grp, count(*) || ':' || sum(row_version::text::bigint) AS mark FROM ${from} GROUP BY ${group}`),
    sql` UNION ALL `,
  )})`
  const batchOf = async (since: Record<string, string> | null) => {
    const table = (t: ReportTables[number]) => sql`${sql.identifier(`r_${t}`)} AS MATERIALIZED (SELECT *, xmin AS row_version FROM ${sql.identifier(t)} ${ownRows()})`
    const small = tables.filter((t) => t !== "leads" && t !== "lead_stage_events").map(table)
    // Each table is read once: every read of a table runs the RLS policy functions for each of its rows. (Only for changed groups the leads
    // are read twice, the first time just their ids.)
    const ids = (from: SQL) => sql`r_ids AS MATERIALIZED (SELECT id, is_demo, archived_at, enquiry_date, ${from})`
    const ctes = since
      ? [
          ...small,
          ids(sql`xmin AS row_version FROM leads ${ownRows()}`),
          marks,
          sql`r_changed AS MATERIALIZED (SELECT DISTINCT coalesce(m.grp, split_part(o.key, ':', 2)::int) AS grp
            FROM r_marks m FULL JOIN json_each_text(${JSON.stringify(since)}::json) o ON o.key = m.key WHERE m.mark IS DISTINCT FROM o.value)`,
          sql`r_leads AS MATERIALIZED (SELECT *, xmin AS row_version FROM leads WHERE id IN (SELECT id FROM r_ids WHERE ${groupSql(sql`id`)} IN (SELECT grp FROM r_changed)))`,
          events(true),
        ]
      : [...small, table("leads"), ids(sql`row_version FROM r_leads`), marks, events(false)]
    const res = await db.execute(sql`
    WITH ${sql.join(ctes, sql`, `)}
    SELECT
      ${fingerprintSql(tables, (t) => (t === "leads" ? sql`r_ids` : (sql.identifier(`r_${t}`) as unknown as SQL)))} AS fp,
      (SELECT json_object_agg(key, mark) FROM r_marks) AS marks,
      ${since ? sql`(SELECT coalesce(json_agg(grp), '[]'::json) FROM r_changed)` : sql`NULL::json`} AS changed,
      (SELECT coalesce(json_agg(t), '[]'::json) FROM (
        SELECT id, lead_type AS "leadType", key, label, rank, category, report_label AS "reportLabel", sort_order AS "sortOrder", is_active AS "isActive"
        FROM r_stage_definitions
      ) t) AS stages,
      (SELECT coalesce(json_agg(t), '[]'::json) FROM (
        SELECT id, (extract(epoch FROM created_at) * 1000000)::bigint AS at, lead_type AS "leadType", external_id AS "externalId", name, phone, platform, source_id AS "sourceId", source_raw AS "sourceRaw",
               enquiry_date AS "enquiryDate", stage_id AS "stageId", assigned_to AS "assignedTo", location,
               non_conversion_reason AS "nonConversionReason", next_follow_up_date AS "nextFollowUpDate",
               ${positions} AS "positionsRequired", job_role AS "jobRole", recruitment_status AS "recruitmentStatus", placement_status AS "placementStatus"
        FROM r_leads ${ofVacancies}
        WHERE ${leadWhere}
        ORDER BY created_at, id
      ) t) AS "leadRows",
      (SELECT coalesce(json_agg(t), '[]'::json) FROM (
        SELECT lead_id AS "leadId", service_type AS "serviceType", follow_up_date AS "followUpDate",
               conversion_status AS "conversionStatus", consultation_status AS "consultationStatus",
               proposal_agreement_status AS "proposalAgreementStatus", follow_up_status AS "followUpStatus"
        FROM r_hr_service_leads
        WHERE lead_id IN (SELECT id FROM r_leads WHERE ${leadWhere})
      ) t) AS "hrRows",
      (SELECT coalesce(json_agg(t), '[]'::json) FROM (
        SELECT id, name FROM r_lead_sources
      ) t) AS sources,
      (SELECT json_object_agg(lead_id, list) FROM r_lead_stage_events ${eventsWhere}) AS events,
      (SELECT coalesce(sum(baselines), 0)::int FROM r_lead_stage_events WHERE baselines > 0 ${baselineWhere}) AS "baselineEvents",
      (SELECT coalesce(json_agg(t), '[]'::json) FROM (
        SELECT id, external_id AS "externalId", income_type AS "incomeType", status, amount, currency,
               income_date AS "incomeDate", invoice_date AS "invoiceDate", related_lead_id AS "relatedLeadId", consultant_id AS "consultantId"
        FROM r_income_entries
        WHERE is_demo = ${demoFlag} AND ${loadMoney}
          AND (related_lead_id IS NULL OR related_lead_id IN (SELECT id FROM r_ids WHERE archived_at IS NULL))
        ORDER BY created_at, id
      ) t) AS income,
      (SELECT coalesce(json_agg(t), '[]'::json) FROM (
        SELECT income_entry_id AS "incomeEntryId", payment_date AS "paymentDate", amount, currency
        FROM r_income_payments
        WHERE ${loadMoney} AND income_entry_id IN (
          SELECT id FROM r_income_entries WHERE is_demo = ${demoFlag}
            AND (related_lead_id IS NULL OR related_lead_id IN (SELECT id FROM r_ids WHERE archived_at IS NULL))
        )
        ORDER BY created_at, id
      ) t) AS payments,
      (SELECT coalesce(json_agg(t), '[]'::json) FROM (
        SELECT period_type AS "periodType", period_start AS "periodStart", income_type AS "incomeType",
               target_amount AS "targetAmount", currency, shortfall_reason AS "shortfallReason", improvement_suggestion AS "improvementSuggestion"
        FROM r_targets
        WHERE is_demo = ${demoFlag} AND ${loadMoney}
      ) t) AS targets,
      (SELECT coalesce(json_agg(t), '[]'::json) FROM (
        SELECT from_currency AS "fromCurrency", to_currency AS "toCurrency", rate, effective_from AS "effectiveFrom", verified, source
        FROM r_exchange_rates
      ) t) AS fx,
      (SELECT max(reporting_date) FROM r_import_batches WHERE status = 'committed' AND is_demo = ${demoFlag}) AS "lastImportDate",
      (SELECT max(d) FROM (
        SELECT max(enquiry_date) AS d FROM r_ids WHERE is_demo = ${demoFlag}
        UNION ALL SELECT max(income_date) FROM r_income_entries WHERE is_demo = ${demoFlag}
        UNION ALL SELECT max(invoice_date) FROM r_income_entries WHERE is_demo = ${demoFlag}
        UNION ALL SELECT max(payment_date) FROM r_income_payments
          WHERE income_entry_id IN (SELECT id FROM r_income_entries WHERE is_demo = ${demoFlag})
      ) activity) AS "latestDate",
      (SELECT json_object_agg(grp, d) FROM (
        SELECT ${groupSql(sql`lead_id`)} AS grp, max(last_date) AS d FROM r_lead_stage_events
        WHERE lead_id IN (SELECT id FROM r_ids WHERE is_demo = ${demoFlag}) GROUP BY 1
      ) t) AS "latestEvents",
      (SELECT coalesce(json_agg(t), '[]'::json) FROM (
        SELECT data_type AS "dataType", max(reporting_date) AS "reportingDate", max(committed_at) AS "committedAt"
        FROM r_import_batches
        WHERE status = 'committed' AND committed_at IS NOT NULL
        GROUP BY data_type
      ) t) AS imports
  `)
    return rowsOf(res)[0] as BatchRow
  }
  const build = (batch: BatchRow, since?: Stored): Loaded => ({ fp: batch.fp, ...buildEngine(batch, scope, engineSettings, today, since) })
  return cachedEngine(
    db,
    variant,
    async () => {
      const loaded = build(await batchOf(null))
      // Only a full load can be brought up to date: a narrower one counts records it does not hold.
      return isFull ? loaded : { ...loaded, parts: undefined }
    },
    async (since, now) => {
      if (!onlyGroupsChanged(tables, since.fingerprint, now)) return null
      const batch = await batchOf(since.parts!.marks)
      // An import can have finished between the two statements.
      return onlyGroupsChanged(tables, since.fingerprint, batch.fp) ? build(batch, since) : null
    },
  )
}

/** The kept leads and the ones just read, both in the order they were added, as one list in that order. */
function mergeLeads(kept: { leads: RLead[]; at: number[] }, read: { leads: RLead[]; at: number[] }) {
  const leads: RLead[] = []
  const at: number[] = []
  let j = 0
  const take = (from: typeof kept, i: number) => void (leads.push(from.leads[i]), at.push(from.at[i]))
  for (let i = 0; i < kept.leads.length; i++) {
    while (j < read.leads.length && (read.at[j] < kept.at[i] || (read.at[j] === kept.at[i] && read.leads[j].id < kept.leads[i].id))) take(read, j++)
    take(kept, i)
  }
  while (j < read.leads.length) take(read, j++)
  return { leads, at }
}

const latest = (dates: (string | null)[]) => dates.reduce((a, b) => (b && (!a || b > a) ? b : a), null)

function buildEngine(batch: BatchRow, scope: Platform | null, settings: EngineSettings, today: string, since?: Stored) {
  const { stages, leadRows, hrRows, sources, income, payments, targets, fx, lastImportDate, latestDate, baselineEvents, imports } = batch
  const last = { d: lastImportDate }
  const hr = new Map(hrRows.map((h) => [h.leadId, h]))
  const srcName = new Map(sources.map((x) => [x.id, x.name]))
  const rows = leadRows.filter((l) => !scope || l.platform === scope)
  const read = {
    at: rows.map((l) => Number(l.at)),
    leads: rows.map((l): RLead => {
      const h = hr.get(l.id)
      return {
        id: l.id,
        type: l.leadType as LeadType,
        externalId: l.externalId,
        name: l.name,
        phone: l.phone,
        platform: l.platform as Platform,
        sourceName: l.sourceId ? (srcName.get(l.sourceId) ?? null) : l.sourceRaw,
        enquiryDate: l.enquiryDate,
        stageId: l.stageId,
        assignedTo: l.assignedTo,
        location: l.location,
        serviceType: h?.serviceType ?? null,
        nonConversionReason: l.nonConversionReason,
        nextFollowUp: l.nextFollowUpDate ?? h?.followUpDate ?? null,
        positionsRequired: l.positionsRequired,
        conversionStatus: h?.conversionStatus ?? null,
        jobRole: l.jobRole,
        recruitmentStatus: l.recruitmentStatus,
        placementStatus: l.placementStatus,
        consultationStatus: h?.consultationStatus ?? null,
        proposalAgreementStatus: h?.proposalAgreementStatus ?? null,
        followUpStatus: h?.followUpStatus ?? null,
      }
    }),
  }
  const groups = new Set(batch.changed)
  const changed = (leadId: string) => groups.has(groupOf(leadId))
  let merged = read
  if (since) {
    const old = since.engine.leads
    const kept = old.flatMap((l, i) => (changed(l.id) ? [] : [i]))
    merged = mergeLeads({ leads: kept.map((i) => old[i]), at: kept.map((i) => since.parts!.at[i]) }, read)
  }
  const { leads, at } = merged
  const leadIds = new Set(read.leads.map((l) => l.id))
  const readEvents = Object.entries(batch.events ?? {}).flatMap(([leadId, list]): REvent[] =>
    scope && !leadIds.has(leadId)
      ? []
      : list
          .split(";")
          .map((e) => e.split(","))
          .sort((a, b) => Number(a[0]) - Number(b[0]))
          .map(([, stageId, source, date, observedFrom]) => ({
            leadId,
            stageId: Number(stageId),
            source: source as EventSource,
            date,
            observedFrom: observedFrom ?? null,
          })),
  )
  const latestEvents = { ...Object.fromEntries(Object.entries(since?.parts?.latestEvents ?? {}).filter(([g]) => !groups.has(Number(g)))), ...batch.latestEvents }
  const engine = new MisEngine({
    stages: stages.map((x) => ({
      id: x.id,
      leadType: x.leadType as LeadType,
      key: x.key,
      label: x.label,
      rank: x.rank,
      category: x.category as StageCategory,
      reportLabel: x.reportLabel,
      sortOrder: x.sortOrder,
      isActive: x.isActive,
    })),
    leads,
    events: since ? since.engine.allEvents.filter((e) => !changed(e.leadId)).concat(readEvents) : readEvents,
    reuse: since && { engine: since.engine, changed },
    income: income.map((i) => ({
      id: i.id,
      externalId: i.externalId,
      type: i.incomeType as IncomeType,
      status: i.status as IncomeStatus,
      amount: Number(i.amount),
      currency: i.currency,
      incomeDate: i.incomeDate,
      invoiceDate: i.invoiceDate,
      relatedLeadId: i.relatedLeadId,
      consultantId: i.consultantId,
    })),
    payments: payments.map((p) => ({ entryId: p.incomeEntryId, date: p.paymentDate, amount: Number(p.amount), currency: p.currency })),
    targets: targets.map((t) => ({
      periodType: t.periodType as "month" | "quarter" | "year",
      periodStart: t.periodStart,
      incomeType: t.incomeType as IncomeType | "all",
      amount: Number(t.targetAmount),
      currency: t.currency,
      shortfallReason: t.shortfallReason,
      improvementSuggestion: t.improvementSuggestion,
    })),
    fxRates: fx.map((r) => ({
      from: r.fromCurrency,
      to: r.toCurrency,
      rate: Number(r.rate),
      effectiveFrom: r.effectiveFrom,
      verified: r.verified,
      source: r.source,
    })),
    settings,
    today,
    lastImportDate: last?.d ?? null,
    // For changed groups the statement saw only their events; the engine then counts them all itself.
    baselineEventCount: since ? undefined : Number(baselineEvents),
    // Freshness per data type rides this batch (fingerprint covers import_batches), so report pages
    // no longer run lastImports() as a second statement on the single pooled socket.
    lastImports: imports ?? [],
    globalLatestActivityDate: latest([latestDate, ...Object.values(latestEvents)]),
  })
  return { engine, parts: { marks: batch.marks ?? {}, latestEvents, at } }
}

/** Consultant budgets, feedback and suggestions (hand-entered), with the consultant's name, for the active data mode. */
export async function loadConsultantBudgets(db: DbOrTx = getDb()): Promise<ConsultantBudgetInput[]> {
  const demoFlag = (await getDataMode(db)) === "demo"
  const rows = await db
    .select({ b: s.consultantBudgets, name: s.user.name })
    .from(s.consultantBudgets)
    .leftJoin(s.user, eq(s.user.id, s.consultantBudgets.consultantId))
    .where(eq(s.consultantBudgets.isDemo, demoFlag))
  return rows.map(({ b, name }) => ({
    consultantId: b.consultantId,
    consultantName: name ?? "Former user",
    periodStart: b.periodStart,
    currency: b.currency,
    budget: b.budgetAmount,
    feedback: b.feedback,
    suggestions: b.improvementSuggestions,
  }))
}
