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

/** The Supabase project ref appears in the pooler username (postgres.<ref>) or the direct host (db.<ref>.supabase.co). */
function assertStagingUrl(name: string, url: string | undefined) {
  if (!url) {
    throw new Error(`ABORT: ${name} is not set in .env.staging.local.`)
  }
  if (url.startsWith("pglite:")) {
    throw new Error(`ABORT: ${name} points to local PGlite, not ${EXPECTED_REF}.`)
  }
  let u: URL
  try {
    u = new URL(url)
  } catch {
    throw new Error(`ABORT: ${name} is not a valid URL.`)
  }
  const userOk = u.username === `postgres.${EXPECTED_REF}` || u.username.endsWith(`.${EXPECTED_REF}`)
  const hostOk = u.hostname === `db.${EXPECTED_REF}.supabase.co` || u.hostname.endsWith(`.${EXPECTED_REF}.supabase.co`)
  if (!userOk && !hostOk) {
    throw new Error(`ABORT: ${name} does not point to staging project ${EXPECTED_REF}.`)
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
