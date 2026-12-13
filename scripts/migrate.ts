/**
 * Apply database migrations and default configuration.
 *   pnpm db:migrate            (uses DATABASE_URL from .env.local / environment)
 * Safe to run repeatedly. Never creates business data.
 */
import { closeDb, databaseKind, databaseUrl } from "@/db"
import { ensureDefaults, runMigrations, withOwnerDb } from "@/db/bootstrap"

async function main() {
  const url = databaseUrl()
  console.log(`Migrating ${url.startsWith("pglite:") ? url : url.replace(/\/\/[^@]*@/, "//***@")} (${databaseKind()})`)
  await withOwnerDb(async (db) => {
    await runMigrations(db)
    await ensureDefaults(db)
  })
  console.log("Done: schema is up to date and default configuration is present.")
  await closeDb()
}

main().catch(async (e) => {
  console.error(e instanceof Error ? e.message : e)
  await closeDb().catch(() => {})
  process.exit(1)
})
