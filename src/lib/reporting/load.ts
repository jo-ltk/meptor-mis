/** Loads committed business data into the reporting engine. One query set per request. */
import { eq, sql, type SQL } from "drizzle-orm"
import { getDb, type DbOrTx } from "@/db"
import { getCurrentOrgId } from "@/db/rls"
import * as s from "@/db/schema"
import { featureSchemaStatus } from "@/db/schema-requirements"
import { today as todayFn } from "@/lib/dates"
import type { EventSource, IncomeStatus, IncomeType, LeadType, Platform, StageCategory } from "@/lib/domain"
import { getDataMode, getSettings } from "@/lib/settings"
import type { AppSettings } from "@/lib/config/defaults"
import { MisEngine, type EngineSettings, type RLead } from "./engine"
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
   * nothing in any reporting table changed since they were read. Omit it (exports, the assistant) to always read afresh.
   */
  cacheScope?: string
}

type BatchRow = {
  stages: (typeof s.stageDefinitions.$inferSelect)[]
  leadRows: (typeof s.leads.$inferSelect)[]
  hrRows: (typeof s.hrServiceLeads.$inferSelect)[]
  sources: (typeof s.leadSources.$inferSelect)[]
  /** Lead id → its events, each "id,stage,source,date,observed from": a sixth of the size of one object per event. */
  events: Record<string, string> | null
  income: (typeof s.incomeEntries.$inferSelect)[]
  payments: (typeof s.incomePayments.$inferSelect)[]
  targets: (typeof s.targets.$inferSelect)[]
  fx: (typeof s.exchangeRates.$inferSelect)[]
  lastImportDate: string | null
  latestActivityDate: string | null
  baselineEvents: number
  imports: { dataType: string; reportingDate: string; committedAt: string }[]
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
 * An engine is never changed after it is built, so requests can share it; its date and settings are part of the key. Bounded: at most ENGINE_DATA_MAX entries, each dropped after ENGINE_DATA_TTL_MS.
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
let vacanciesReady = false // asked until it is: a table that is there stays there
const tablesOf = async (db: DbOrTx) => {
  vacanciesReady ||= (await featureSchemaStatus(db)).vacancies === "ready"
  return REPORT_TABLES.filter((t) => vacanciesReady || t !== "vacancies")
}
type ReportTables = Awaited<ReturnType<typeof tablesOf>>
const ENGINE_DATA_TTL_MS = 30 * 60_000
const ENGINE_DATA_MAX = 8
const engineData = new Map<string, { fingerprint: string; engine: MisEngine; expires: number }>()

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
  const row = (Array.isArray(res) ? res[0] : (res as { rows: unknown[] }).rows[0]) as { fp: string }
  return String(row.fp)
}

/** `full`: the key of the unrestricted load. It holds everything a lead-type or no-money load holds, so a stored one serves those too. */
async function cachedEngine(
  db: DbOrTx,
  variant: string | null,
  full: string | null,
  read: () => Promise<{ fp: string; engine: MisEngine }>,
): Promise<MisEngine> {
  if (!variant || process.env.MIS_ENGINE_CACHE === "off") return (await read()).engine
  const now = Date.now()
  const stored = full && engineData.has(full) ? full : variant
  const hit = engineData.get(stored)
  // The fingerprint reads every row once; without a usable stored copy there is nothing to compare, and the batch brings its own.
  if (hit) {
    engineData.delete(stored)
    if (hit.expires > now && hit.fingerprint === (await reportDataFingerprint(db))) {
      engineData.set(stored, hit) // most recently used last
      if (process.env.MIS_QUERY_LOG === "1") console.log("[engine-cache] hit")
      return hit.engine
    }
  }
  if (process.env.MIS_QUERY_LOG === "1") console.log("[engine-cache] miss")
  const { fp, engine } = await read()
  engineData.set(variant, { fingerprint: fp, engine, expires: now + ENGINE_DATA_TTL_MS })
  while (engineData.size > ENGINE_DATA_MAX) engineData.delete(engineData.keys().next().value!)
  return engine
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
  // Batch all 10 reporting reads into a single SQL round trip inside the caller's RLS transaction. Rows come in insertion
  // order (created_at, id): lists with ties (e.g. the employer top 10) no longer depend on which index the planner picks.
  const scope = opts.platform ?? null
  const types = opts.leadTypes?.length ? opts.leadTypes : null
  const loadMoney = opts.money !== false && scope === null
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
  const today = opts.today ?? todayFn(settings.timeZone)
  const engineSettings: EngineSettings = {
    baseCurrency: settings.baseCurrency,
    currencies: settings.currencies,
    overdueIncludesOnHold: settings.overdueIncludesOnHold,
    weekStartDay: settings.weekStartDay,
    fyStartMonth: settings.fyStartMonth,
  }
  const keyOf = (...load: unknown[]) => (opts.cacheScope ? `${opts.cacheScope}\n${JSON.stringify([demoFlag, ...load, today, engineSettings])}` : null)
  const variant = keyOf(scope, types, loadMoney, opts.dateRange ?? null)
  const full = scope || opts.dateRange ? null : keyOf(null, null, true, null)
  const tables = await tablesOf(db)
  // What an employer needs is what their vacancies add up to; the number on the record only counts while there is none.
  const withVacancies = tables.includes("vacancies")
  const positions = withVacancies ? sql`coalesce(vacancy_positions, positions_required)` : sql`positions_required`
  const ofVacancies = withVacancies
    ? sql`LEFT JOIN (SELECT employer_lead_id, sum(positions)::int AS vacancy_positions FROM r_vacancies GROUP BY employer_lead_id) v ON v.employer_lead_id = id`
    : sql``
  // One row per lead, not per event: everything below then goes through a seventh of the rows. Put in order by buildEngine.
  const events = sql`r_lead_stage_events AS MATERIALIZED (
      SELECT lead_id, string_agg(concat_ws(',', id, stage_id, event_source, event_date, observed_from), ';') AS list, max(event_date) AS last_date,
             count(*) FILTER (WHERE event_source = 'baseline') AS baselines
             ${opts.dateRange ? sql`, bool_or(event_date BETWEEN ${opts.dateRange.from} AND ${opts.dateRange.to}) AS in_range` : sql``}
      FROM lead_stage_events ${ownRows()} GROUP BY lead_id)`
  return cachedEngine(db, variant, full, async () => {
    const res = await db.execute(sql`
    WITH ${sql.join(
      // Each table is read once: every read of a table runs the RLS policy functions for each of its rows.
      tables.map((t) =>
        t === "lead_stage_events"
          ? events
          : sql`${sql.identifier(`r_${t}`)} AS MATERIALIZED (SELECT *, xmin AS row_version FROM ${sql.identifier(t)} ${ownRows()})`,
      ),
      sql`, `,
    )}
    SELECT
      ${fingerprintSql(tables, (t) => sql.identifier(`r_${t}`) as unknown as SQL)} AS fp,
      (SELECT coalesce(json_agg(t), '[]'::json) FROM (
        SELECT id, lead_type AS "leadType", key, label, rank, category, report_label AS "reportLabel", sort_order AS "sortOrder", is_active AS "isActive"
        FROM r_stage_definitions
      ) t) AS stages,
      (SELECT coalesce(json_agg(t), '[]'::json) FROM (
        SELECT id, lead_type AS "leadType", external_id AS "externalId", name, phone, platform, source_id AS "sourceId", source_raw AS "sourceRaw",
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
          AND (related_lead_id IS NULL OR related_lead_id IN (SELECT id FROM r_leads WHERE archived_at IS NULL))
        ORDER BY created_at, id
      ) t) AS income,
      (SELECT coalesce(json_agg(t), '[]'::json) FROM (
        SELECT income_entry_id AS "incomeEntryId", payment_date AS "paymentDate", amount, currency
        FROM r_income_payments
        WHERE ${loadMoney} AND income_entry_id IN (
          SELECT id FROM r_income_entries WHERE is_demo = ${demoFlag}
            AND (related_lead_id IS NULL OR related_lead_id IN (SELECT id FROM r_leads WHERE archived_at IS NULL))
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
        SELECT max(enquiry_date) AS d FROM r_leads WHERE is_demo = ${demoFlag}
        UNION ALL SELECT max(last_date) FROM r_lead_stage_events
          WHERE lead_id IN (SELECT id FROM r_leads WHERE is_demo = ${demoFlag})
        UNION ALL SELECT max(income_date) FROM r_income_entries WHERE is_demo = ${demoFlag}
        UNION ALL SELECT max(invoice_date) FROM r_income_entries WHERE is_demo = ${demoFlag}
        UNION ALL SELECT max(payment_date) FROM r_income_payments
          WHERE income_entry_id IN (SELECT id FROM r_income_entries WHERE is_demo = ${demoFlag})
      ) activity) AS "latestActivityDate",
      (SELECT coalesce(json_agg(t), '[]'::json) FROM (
        SELECT data_type AS "dataType", max(reporting_date) AS "reportingDate", max(committed_at) AS "committedAt"
        FROM r_import_batches
        WHERE status = 'committed' AND committed_at IS NOT NULL
        GROUP BY data_type
      ) t) AS imports
  `)
    const batch = (Array.isArray(res) ? res[0] : (res as { rows: unknown[] }).rows[0]) as BatchRow
    return { fp: batch.fp, engine: buildEngine(batch, scope, engineSettings, today) }
  })
}

function buildEngine(batch: BatchRow, scope: Platform | null, settings: EngineSettings, today: string) {
  const { stages, leadRows, hrRows, sources, events, income, payments, targets, fx, lastImportDate, latestActivityDate, baselineEvents, imports } = batch
  const last = { d: lastImportDate }
  const hr = new Map(hrRows.map((h) => [h.leadId, h]))
  const srcName = new Map(sources.map((x) => [x.id, x.name]))
  const leads: RLead[] = leadRows
    .filter((l) => !scope || l.platform === scope)
    .map((l) => {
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
    })
  const leadIds = new Set(leads.map((l) => l.id))
  return new MisEngine({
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
    events: Object.entries(events ?? {}).flatMap(([leadId, list]) =>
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
    ),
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
    baselineEventCount: Number(baselineEvents),
    // Freshness per data type rides this batch (fingerprint covers import_batches), so report pages
    // no longer run lastImports() as a second statement on the single pooled socket.
    lastImports: imports ?? [],
    globalLatestActivityDate: latestActivityDate ?? null,
  })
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
