/**
 * Per-feature schema detection. Each feature depends only on its own migration, never on a later one:
 *  - vacancies (0052): public.vacancies + public.candidate_submissions
 *  - team (0053): app_list_organisation_members(uuid, text) + app_manage_organisation_member(uuid, text, text)
 *  - bdArchive (0056): archived_at on the six bd_* tables. Optional: its absence must never block
 *    vacancies/team or overall readiness; only BD archiving stays pending.
 *
 * Existence is probed in pg_catalog (readable by every role), NOT with to_regclass / to_regprocedure /
 * information_schema: those answer for the calling role's visibility, so an object that exists but whose
 * grants were not applied to the runtime role can look "missing" and send an admin to re-apply a migration
 * that is already applied. Privileges are checked separately (has_table_privilege / has_function_privilege /
 * has_column_privilege) so callers distinguish "migration not applied" (missing) from "applied but the
 * runtime role has no grant" (no_access) — the fix for the second is the grants in the APPLY file, or
 * pointing DATABASE_URL at the same database/role the verification SELECT ran against. Probes never touch
 * the objects, so a behind database never raises 42P01/42883 and poisons the caller's transaction.
 */
import { sql } from "drizzle-orm"
import type { DbOrTx } from "./index"

/** Functions only the newest migrations create (0053 team listing): admin/users crashes without it. */
export const REQUIRED_FUNCTIONS = ["public.app_list_organisation_members(uuid, text)"] as const

export const REQUIRED_RELATIONS = [
  "public.dashboard_preferences", // 0043, read by /dashboard
  "public.organisation_licences", // 0044, read by every licence check
  "public.ad_spend", // 0049, read by the Google Ads and Meta Ads pages
  "public.vacancies", // 0052, read by the Vacancies page and lead details
  "public.candidate_submissions", // 0052, read by candidate/employer lead details
] as const

export type FeatureSchemaStatus = "ready" | "missing" | "no_access"
export type FeatureSchema = {
  core: FeatureSchemaStatus
  vacancies: FeatureSchemaStatus
  team: FeatureSchemaStatus
  bdArchive: FeatureSchemaStatus
}

const BD_ARCHIVE_TABLES = ["bd_companies", "bd_enquiries", "bd_quotations", "bd_work_orders", "bd_invoices", "bd_payments"] as const

function parseQualified(name: string): { schema: string; object: string } {
  const [schema, object] = name.split(".", 2)
  return object ? { schema, object } : { schema: "public", object: schema }
}

/** True when the relation exists in pg_catalog, regardless of the calling role's grants. */
export async function hasRelation(db: DbOrTx, relation: string): Promise<boolean> {
  const { schema, object } = parseQualified(relation)
  const [row] = executeRows<{ present: boolean }>(
    await db.execute(sql`
      SELECT EXISTS (
        SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = ${schema} AND c.relname = ${object} AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
      ) AS present`),
  )
  return row?.present === true
}

/**
 * True when a function with exactly this signature exists in pg_catalog, regardless of grants.
 * Argument types are compared via oidvectortypes (e.g. "uuid, text"); pg_get_function_identity_arguments
 * would include parameter names (p_organisation_id uuid, ...) and never match the call signature.
 */
export async function hasProcedure(db: DbOrTx, procedure: string): Promise<boolean> {
  const match = /^([^.(]+)\.([^.(]+)\((.*)\)$/.exec(procedure.trim())
  if (!match) return false
  const [, schema, object, args] = match
  const normalized = args
    .replace(/\s+/g, " ")
    .replace(/\s*,\s*/g, ", ")
    .trim()
  const [row] = executeRows<{ present: boolean }>(
    await db.execute(sql`
      SELECT EXISTS (
        SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = ${schema} AND p.proname = ${object} AND oidvectortypes(p.proargtypes) = ${normalized}
      ) AS present`),
  )
  return row?.present === true
}

/**
 * One-query per-feature status. `core` covers the pre-0052 required relations (dashboard, licences,
 * ad spend); vacancies/team/bdArchive each stand on their own migration only.
 */
export async function featureSchemaStatus(db: DbOrTx): Promise<FeatureSchema> {
  const [row] = executeRows<Record<keyof FeatureSchema, FeatureSchemaStatus>>(
    await db.execute(sql`
      WITH rel AS (
        SELECT c.relname, has_table_privilege(current_user, c.oid, 'SELECT') AS can_select
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
      ),
      fn AS (
        SELECT p.proname, oidvectortypes(p.proargtypes) AS args,
               has_function_privilege(current_user, p.oid, 'EXECUTE') AS can_execute
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
      ),
      archive_cols AS (
        SELECT c.relname, has_column_privilege(current_user, c.oid, 'archived_at', 'UPDATE') AS can_update
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'archived_at' AND NOT a.attisdropped
        WHERE n.nspname = 'public'
          AND c.relname IN (${sql.join(
            BD_ARCHIVE_TABLES.map((t) => sql`${t}`),
            sql`, `,
          )})
      )
      SELECT
        CASE
          WHEN (SELECT count(*) FROM rel WHERE relname IN ('dashboard_preferences', 'organisation_licences', 'ad_spend')) < 3 THEN 'missing'
          WHEN EXISTS (SELECT 1 FROM rel WHERE relname IN ('dashboard_preferences', 'organisation_licences', 'ad_spend') AND NOT can_select) THEN 'no_access'
          ELSE 'ready' END AS core,
        CASE
          WHEN (SELECT count(*) FROM rel WHERE relname IN ('vacancies', 'candidate_submissions')) < 2 THEN 'missing'
          WHEN EXISTS (SELECT 1 FROM rel WHERE relname IN ('vacancies', 'candidate_submissions') AND NOT can_select) THEN 'no_access'
          ELSE 'ready' END AS vacancies,
        CASE
          WHEN NOT EXISTS (SELECT 1 FROM fn WHERE proname = 'app_list_organisation_members' AND args = 'uuid, text')
            OR NOT EXISTS (SELECT 1 FROM fn WHERE proname = 'app_manage_organisation_member' AND args = 'uuid, text, text') THEN 'missing'
          WHEN EXISTS (SELECT 1 FROM fn WHERE (proname, args) IN (('app_list_organisation_members', 'uuid, text'), ('app_manage_organisation_member', 'uuid, text, text')) AND NOT can_execute) THEN 'no_access'
          ELSE 'ready' END AS team,
        CASE
          WHEN (SELECT count(*) FROM archive_cols) < ${BD_ARCHIVE_TABLES.length} THEN 'missing'
          WHEN EXISTS (SELECT 1 FROM archive_cols WHERE NOT can_update) THEN 'no_access'
          ELSE 'ready' END AS "bdArchive"`),
  )
  const catalog: FeatureSchema = {
    core: row?.core ?? "missing",
    vacancies: row?.vacancies ?? "missing",
    team: row?.team ?? "missing",
    bdArchive: row?.bdArchive ?? "missing",
  }
  // Direct-probe fallback: in production the catalog probe reported vacancies/team "missing"
  // while the admin's verification SELECT (to_regclass/to_regprocedure, journal 4) showed both
  // present. Catalog visibility under the restricted runtime role / pooler search_path cannot
  // be trusted alone, so when catalog says not-ready, ask the objects themselves and classify
  // by SQLSTATE: success = ready, 42501 = no_access, 42P01/42883 = missing.
  if (catalog.vacancies !== "ready") catalog.vacancies = await probeVacancies(db)
  if (catalog.team !== "ready") catalog.team = await probeTeam(db)
  return catalog
}

let vacanciesSeen = false
/**
 * Vacancies need migration 0052 and its grants: "missing" before it, "no_access" without the grants (a query would then break the whole
 * transaction). Asked only until the answer is "ready": a table that is there stays there.
 */
export async function vacanciesStatus(db: DbOrTx): Promise<FeatureSchemaStatus> {
  if (vacanciesSeen) return "ready"
  const { vacancies } = await featureSchemaStatus(db)
  vacanciesSeen = vacancies === "ready"
  return vacancies
}
export const vacanciesReady = async (db: DbOrTx) => (await vacanciesStatus(db)) === "ready"

export function classifyProbeError(err: unknown): FeatureSchemaStatus {
  const code = (err as { code?: string; cause?: { code?: string } })?.code ?? (err as { cause?: { code?: string } })?.cause?.code
  if (code === "42501") return "no_access"
  if (code === "42P01" || code === "42883" || code === "3F000") return "missing"
  return "missing"
}

/** Run a probe inside a savepoint so a failure never poisons the caller's transaction. */
async function probe(db: DbOrTx, query: ReturnType<typeof sql>): Promise<FeatureSchemaStatus> {
  try {
    await db.execute(sql`SAVEPOINT feature_schema_probe`)
  } catch {
    // Not in a transaction (or savepoints unsupported): probe directly.
    try { await db.execute(query); return "ready" } catch (err) { return classifyProbeError(err) }
  }
  try {
    await db.execute(query)
    await db.execute(sql`RELEASE SAVEPOINT feature_schema_probe`)
    return "ready"
  } catch (err) {
    try { await db.execute(sql`ROLLBACK TO SAVEPOINT feature_schema_probe`); await db.execute(sql`RELEASE SAVEPOINT feature_schema_probe`) } catch { /* ignore */ }
    return classifyProbeError(err)
  }
}

async function probeVacancies(db: DbOrTx): Promise<FeatureSchemaStatus> {
  const a = await probe(db, sql`SELECT 1 FROM public.vacancies LIMIT 0`)
  if (a !== "ready") return a
  const b = await probe(db, sql`SELECT 1 FROM public.candidate_submissions LIMIT 0`)
  return b === "ready" ? "ready" : b
}

async function probeTeam(db: DbOrTx): Promise<FeatureSchemaStatus> {
  // Safe call: null org / no verified actor returns zero rows, never mutates.
  // Manage function is never called (it mutates); its existence is checked by name in
  // pg_proc without signature matching (oidvectortypes formatting/defaults vary).
  const list = await probe(db, sql`SELECT * FROM public.app_list_organisation_members(NULL::uuid, NULL::text) LIMIT 0`)
  if (list !== "ready") return list
  try {
    const [row] = executeRows<{ present: boolean; can_execute: boolean }>(
      await db.execute(sql`
        SELECT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                       WHERE n.nspname = 'public' AND p.proname = 'app_manage_organisation_member') AS present,
               COALESCE((SELECT bool_or(has_function_privilege(current_user, p.oid, 'EXECUTE'))
                         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                         WHERE n.nspname = 'public' AND p.proname = 'app_manage_organisation_member'), false) AS can_execute`),
    )
    if (!row?.present) return "missing"
    return row.can_execute ? "ready" : "no_access"
  } catch (err) {
    return classifyProbeError(err)
  }
}

/** Rows from db.execute (postgres-js returns an array, PGlite an object with rows). */
export function executeRows<T>(res: unknown): T[] {
  if (Array.isArray(res)) return res as T[]
  return ((res as { rows?: T[] } | null | undefined)?.rows ?? []) as T[]
}
