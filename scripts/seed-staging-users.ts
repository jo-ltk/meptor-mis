/**
 * Create the 4 staging-only test role accounts in meptor-staging:
 *   admin@staging.invalid, manager@staging.invalid, employee@staging.invalid, viewer@staging.invalid
 *
 * Usage:
 *   npx tsx --conditions=react-server --env-file=.env.staging.local scripts/seed-staging-users.ts
 */
import { eq } from "drizzle-orm"
import { closeDb, getAuthDb, schema } from "@/db"
import { getAuth } from "@/lib/auth"

const EXPECTED_REF = "cgswknpladbtlwzfyxby"
const PASSWORD = process.env.STAGING_QA_PASSWORD
if (!PASSWORD) {
  throw new Error("ABORT: STAGING_QA_PASSWORD must be set; staging accounts are never created with a default password.")
}

/** The Supabase project ref appears in the pooler username (postgres.<ref>) or the direct host (db.<ref>.supabase.co). */
function assertStagingUrl(name: string, url: string | undefined) {
  if (!url) throw new Error(`ABORT: ${name} is not set.`)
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

const USERS = [
  { email: "admin@staging.invalid", name: "STAGING Admin", role: "admin" as const },
  { email: "manager@staging.invalid", name: "STAGING Manager", role: "manager" as const },
  { email: "employee@staging.invalid", name: "STAGING Employee", role: "employee" as const },
  { email: "viewer@staging.invalid", name: "STAGING Viewer", role: "viewer" as const },
]

async function main() {
  // getAuthDb() prefers AUTH_DATABASE_URL: both URLs must point at the staging project.
  assertStagingUrl("DATABASE_URL", process.env.DATABASE_URL)
  if (process.env.AUTH_DATABASE_URL) assertStagingUrl("AUTH_DATABASE_URL", process.env.AUTH_DATABASE_URL)

  const db = getAuthDb()
  const auth = getAuth()

  for (const u of USERS) {
    const existing = await db.select({ id: schema.user.id }).from(schema.user).where(eq(schema.user.email, u.email)).limit(1)
    if (existing.length > 0) {
      console.log(`EXISTS: ${u.email} (${u.role})`)
      continue
    }
    await auth.api.createUser({
      body: {
        email: u.email,
        password: PASSWORD,
        name: u.name,
        role: u.role,
      },
    })
    console.log(`CREATED: ${u.email} (${u.role})`)
  }

  await closeDb()
}

main().catch(async (err) => {
  console.error("SEED_ERROR:", err instanceof Error ? err.message : String(err))
  if (err && typeof err === "object" && "cause" in err) {
    console.error("CAUSE:", (err as { cause: unknown }).cause)
  }
  await closeDb().catch(() => {})
  process.exit(1)
})
