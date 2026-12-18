/**
 * Deployment safety gate: is the target database compatible with the migrations this build ships?
 *
 *   pnpm schema:check                                   offline: journal/SQL integrity only (CI)
 *   pnpm schema:check --database-url-env NAME           also compare against the database in env var NAME
 *
 * Read-only (SELECTs only). The URL is read from the named environment variable and never printed.
 * Exit 0 = compatible, 1 = NOT compatible / integrity error, 2 = usage or connection error.
 * Use a runtime or read-only role; it needs SELECT on drizzle.__drizzle_migrations and information_schema.
 * Do not point this at production unless the owner has asked for the pre-promotion check.
 */
import path from "node:path"
import postgres from "postgres"
import { compareApplied, readJournal, type AppliedMigration } from "../src/lib/release/migration-compat"

async function main() {
  const args = process.argv.slice(2)
  const i = args.indexOf("--database-url-env")
  const envName = i >= 0 ? args[i + 1] : undefined
  if (i >= 0 && !envName) {
    console.error("--database-url-env needs a variable name")
    process.exit(2)
  }

  const { entries, errors } = readJournal(path.resolve(process.cwd(), "drizzle"))
  if (errors.length) {
    console.error("MIGRATION JOURNAL INTEGRITY FAILED:")
    for (const e of errors) console.error(" - " + e)
    process.exit(1)
  }
  console.log(`Journal OK: ${entries.length} migrations, latest ${entries.at(-1)?.tag}`)
  if (!envName) {
    console.log("Offline check only (no database compared).")
    return
  }

  const url = process.env[envName]
  if (!url) {
    console.error(`Environment variable ${envName} is not set`)
    process.exit(2)
  }
  const sql = postgres(url, { max: 1, connect_timeout: 15, idle_timeout: 5, prepare: false, onnotice: () => {} })
  try {
    const cols = (await sql`
      select table_name as "table", column_name as "column" from information_schema.columns
      where table_schema = 'public' and table_name in ('organisations','organisation_members','session')`) as unknown as {
      table: string
      column: string | null
    }[]
    const tables = (await sql`select table_name as "table" from information_schema.tables where table_schema='public'`) as unknown as {
      table: string
    }[]
    let applied: AppliedMigration[]
    try {
      applied = (await sql`select hash, created_at from drizzle.__drizzle_migrations`) as unknown as AppliedMigration[]
    } catch {
      // Fail closed, but still say what the catalog shows: the runtime role (meptor_app) cannot read schema drizzle.
      const problems = compareApplied(entries, [], [...cols, ...tables.map((t) => ({ table: t.table, column: null }))]).schemaProblems
      console.error("Cannot read drizzle.__drizzle_migrations with this role (use the migrator/owner role).")
      if (problems.length) console.error("Catalog check with this role: NOT compatible:\n - " + problems.join("\n - "))
      process.exit(2)
    }
    const report = compareApplied(entries, applied, [...cols, ...tables.map((t) => ({ table: t.table, column: null }))])
    console.log(JSON.stringify(report, null, 2))
    if (!report.ok) {
      console.error("\nNOT COMPATIBLE: apply the missing migrations (backup -> migrate -> grants -> verify) BEFORE promoting this build.")
      process.exit(1)
    }
    if (report.unknownApplied > 0)
      console.warn(`WARNING: database has ${report.unknownApplied} migration(s) this build does not know (database ahead of build).`)
    console.log("COMPATIBLE: every migration in this build is applied.")
  } catch (e) {
    console.error(
      "Could not query the database:",
      e instanceof Error ? e.message.replace(/postgres(ql)?:\/\/\S+/gi, "<url>") : "unknown error",
    )
    process.exit(2)
  } finally {
    await sql.end({ timeout: 5 })
  }
}

main()
