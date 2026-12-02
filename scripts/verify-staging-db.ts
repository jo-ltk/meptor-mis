/**
 * Verify that .env.staging.local points exclusively to the meptor-staging
 * Supabase project (ref: cgswknpladbtlwzfyxby) before running any migrations or tests.
 *
 * Usage:
 *   npx tsx --env-file=.env.staging.local scripts/verify-staging-db.ts
 *
 * Never prints passwords or full connection strings.
 */
import postgres from "postgres"

const EXPECTED_REF = "cgswknpladbtlwzfyxby"

function assertStagingUrl(name: string, url: string | undefined) {
  if (!url) {
    throw new Error(`ABORT: ${name} is not set in .env.staging.local.`)
  }
  if (url.startsWith("pglite:")) {
    throw new Error(`ABORT: ${name} points to local PGlite, not ${EXPECTED_REF}.`)
  }
  if (!url.includes(EXPECTED_REF)) {
    throw new Error(`ABORT: ${name} does not reference staging project ${EXPECTED_REF}.`)
  }
}

async function main() {
  const dbUrl = process.env.DATABASE_URL
  const authUrl = process.env.AUTH_DATABASE_URL

  assertStagingUrl("DATABASE_URL", dbUrl)
  if (authUrl) {
    assertStagingUrl("AUTH_DATABASE_URL", authUrl)
  }

  const sql = postgres(dbUrl!, { max: 1, connect_timeout: 15 })
  try {
    const [row] = await sql`SELECT current_database() AS db, current_user AS usr`
    console.log(`OK: Connected to staging project ${EXPECTED_REF} (db=${row.db}, user=${row.usr}).`)
  } finally {
    await sql.end()
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
})
