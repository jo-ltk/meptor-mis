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
const PASSWORD = process.env.STAGING_QA_PASSWORD || "StagingPassword123!"

const USERS = [
  { email: "admin@staging.invalid", name: "STAGING Admin", role: "admin" as const },
  { email: "manager@staging.invalid", name: "STAGING Manager", role: "manager" as const },
  { email: "employee@staging.invalid", name: "STAGING Employee", role: "employee" as const },
  { email: "viewer@staging.invalid", name: "STAGING Viewer", role: "viewer" as const },
]

async function main() {
  const url = process.env.DATABASE_URL || ""
  if (!url.includes(EXPECTED_REF)) {
    throw new Error(`ABORT: DATABASE_URL must point to staging project ${EXPECTED_REF}.`)
  }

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
