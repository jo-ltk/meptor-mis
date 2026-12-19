/**
 * Schema/application compatibility gate (pure functions; file reads only in `readJournal`).
 *
 * Why: production once served a build that queried `session.active_organisation_id` before migration 0018 had
 * been applied (PostgreSQL 42703). A build must never be promoted while the target database lacks a migration the
 * build ships. Used by `pnpm schema:check` (offline in CI, `--database-url-env` against the target before promote).
 */
import { createHash } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"

/** `hash` is the sha256 of the file as read; `altHashes` are the same file with LF-only / CRLF-only line endings. */
export type JournalEntry = { idx: number; when: number; tag: string; hash: string; altHashes?: string[] }
export type AppliedMigration = { hash: string; created_at: number | string | bigint }

/** Columns/tables that the running application queries unconditionally; a missing one is a hard failure. */
export const REQUIRED_SCHEMA: ReadonlyArray<{ table: string; column?: string; migration: string }> = [
  { table: "organisations", migration: "0017" },
  { table: "organisation_members", migration: "0017" },
  { table: "session", column: "active_organisation_id", migration: "0018_session_active_org" },
  { table: "organisation_invitations", migration: "0022" },
  { table: "organisation_integrations", migration: "0023" },
  { table: "subscription_plans", migration: "0025" },
  { table: "organisation_subscriptions", migration: "0025" },
  { table: "billing_webhook_events", migration: "0025" },
  { table: "app_rate_limits", migration: "0032" },
]

const stripSqlComments = (sql: string) => sql.replace(/\/\*[\s\S]*?\*\//g, "").replace(/--[^\n]*/g, "")

export function readJournal(drizzleDir: string): { entries: JournalEntry[]; errors: string[] } {
  const errors: string[] = []
  const journalPath = path.join(drizzleDir, "meta", "_journal.json")
  if (!existsSync(journalPath)) return { entries: [], errors: [`missing ${journalPath}`] }
  const raw = JSON.parse(readFileSync(journalPath, "utf8")) as { entries: { idx: number; when: number; tag: string }[] }
  const entries: JournalEntry[] = []
  let prevWhen = -Infinity
  raw.entries.forEach((e, i) => {
    const file = path.join(drizzleDir, `${e.tag}.sql`)
    if (e.idx !== i) errors.push(`journal idx ${e.idx} at position ${i} (${e.tag}) is not sequential`)
    if (!e.tag.startsWith(String(e.idx).padStart(4, "0") + "_")) errors.push(`tag ${e.tag} does not match idx ${e.idx}`)
    if (!(e.when > prevWhen)) {
      errors.push(
        `journal 'when' for ${e.tag} is not strictly increasing; drizzle would silently skip it on databases already past ${prevWhen}`,
      )
    }
    prevWhen = e.when
    if (!existsSync(file)) {
      errors.push(`journal entry ${e.tag} has no SQL file`)
      return
    }
    const sql = readFileSync(file, "utf8")
    // Migrations after 0013 must use public.app_hmac_sha256, never pgcrypto (blocked for the Supabase owner role).
    if (e.idx >= 14 && /\bcreate\s+extension\b[^;]*pgcrypto|\b(hmac|digest|crypt|gen_salt)\s*\(/i.test(stripSqlComments(sql))) {
      errors.push(`${e.tag} calls pgcrypto; use public.app_hmac_sha256`)
    }
    // Drizzle stores sha256 of the raw file text as the migration hash.
    // A git checkout with core.autocrlf rewrites line endings, so the same migration has different bytes (and a
    // different hash) on Windows and Linux. Keep every variant and let `compareApplied` match any of them.
    const sha = (t: string) => createHash("sha256").update(t).digest("hex")
    const lf = sql.replace(/\r\n/g, "\n")
    const alt = [...new Set([sha(lf), sha(lf.replace(/\n/g, "\r\n"))])]
    entries.push({ ...e, hash: sha(sql), altHashes: alt })
  })
  return { entries, errors }
}

export type CompatReport = {
  ok: boolean
  journalCount: number
  appliedCount: number
  missing: string[] // journal migrations not applied to the database -> build is NOT compatible
  skippedByDrizzle: string[] // missing AND older than the newest applied migration: drizzle's migrator would silently skip them
  unknownApplied: number // applied hashes the build does not know -> database is ahead (rollback hazard)
  latestJournalTag: string | null
  schemaProblems: string[]
}

export function compareApplied(
  entries: JournalEntry[],
  applied: AppliedMigration[],
  presentColumns?: { table: string; column: string | null }[],
): CompatReport {
  const appliedHashes = new Set(applied.map((a) => a.hash))
  const variants = (e: JournalEntry) => [e.hash, ...(e.altHashes ?? [])]
  const journalHashes = new Set(entries.flatMap(variants))
  const missingEntries = entries.filter((e) => !variants(e).some((h) => appliedHashes.has(h)))
  const missing = missingEntries.map((e) => e.tag)
  // drizzle-orm's migrator only runs migrations whose `when` is newer than the newest applied created_at.
  const newestApplied = applied.reduce((m, a) => Math.max(m, Number(a.created_at)), -Infinity)
  const skippedByDrizzle = missingEntries.filter((e) => e.when <= newestApplied).map((e) => e.tag)
  const unknownApplied = applied.filter((a) => !journalHashes.has(a.hash)).length
  const schemaProblems: string[] = []
  if (presentColumns) {
    for (const r of REQUIRED_SCHEMA) {
      const found = presentColumns.some((p) => p.table === r.table && (r.column ? p.column === r.column : true))
      if (!found) schemaProblems.push(`${r.table}${r.column ? "." + r.column : ""} is missing (from ${r.migration})`)
    }
  }
  return {
    ok: missing.length === 0 && schemaProblems.length === 0 && skippedByDrizzle.length === 0,
    journalCount: entries.length,
    appliedCount: applied.length,
    missing,
    skippedByDrizzle,
    unknownApplied,
    latestJournalTag: entries.at(-1)?.tag ?? null,
    schemaProblems,
  }
}

/** Features gated on a single migration each; a later pending migration never blocks an earlier feature. */
export const FEATURE_MIGRATIONS = {
  vacancies: "0052", // vacancies + candidate_submissions tables
  team: "0053", // app_list/app_manage organisation member functions
  bdArchive: "0056", // BD archive columns (optional: only archiving waits for it)
} as const

export type FeatureMigrationStatus = Record<keyof typeof FEATURE_MIGRATIONS, "ready" | "pending">

/**
 * Per-feature readiness from the applied journal. With 0052-0055 applied (journal count 4 for
 * that range) and 0056 absent: vacancies and team are ready, only bdArchive is pending.
 */
export function featureMigrationStatus(entries: JournalEntry[], applied: AppliedMigration[]): FeatureMigrationStatus {
  const appliedHashes = new Set(applied.map((a) => a.hash))
  const isApplied = (prefix: string) =>
    entries.some((e) => e.tag.startsWith(`${prefix}_`) && [e.hash, ...(e.altHashes ?? [])].some((h) => appliedHashes.has(h)))
  return {
    vacancies: isApplied(FEATURE_MIGRATIONS.vacancies) ? "ready" : "pending",
    team: isApplied(FEATURE_MIGRATIONS.team) ? "ready" : "pending",
    bdArchive: isApplied(FEATURE_MIGRATIONS.bdArchive) ? "ready" : "pending",
  }
}
