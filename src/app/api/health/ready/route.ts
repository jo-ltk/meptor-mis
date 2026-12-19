import { NextResponse } from "next/server"
import { sql } from "drizzle-orm"
import { getDb } from "@/db"
import { executeRows, REQUIRED_FUNCTIONS, REQUIRED_RELATIONS } from "@/db/schema-requirements"

const DB_TIMEOUT_MS = 3000
// Cache the probe briefly so unauthenticated polling cannot hammer the DB.
let cached: { at: number; status: number; body: Record<string, string> } | null = null
/** Test hook: module-scope cache must not leak between tests. */
export function __resetReadyCacheForTests() {
  cached = null
}

function withTimeout<T>(p: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("Database health check timed out")), DB_TIMEOUT_MS)
  })
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer))
}

/**
 * Readiness probe: verifies database connectivity and that the schema is at least as new as the code (a build deployed before its
 * migrations would otherwise fail on pages such as the dashboard). Never exposes internal details.
 */
export async function GET() {
  if (cached && Date.now() - cached.at < 10_000) return NextResponse.json(cached.body, { status: cached.status })
  const respond = (body: Record<string, string>, status: number) => {
    if (status === 200) cached = { at: Date.now(), status, body } // never cache failures: recovery must show immediately
    return NextResponse.json(body, { status })
  }
  const timestamp = new Date().toISOString()
  const db = getDb()
  try {
    await withTimeout(db.execute(sql`SELECT 1`))
  } catch {
    return respond({ status: "not_ready", database: "unavailable", timestamp }, 503)
  }
  try {
    const names = sql.join(
      [
        ...REQUIRED_RELATIONS.map((r) => sql`to_regclass(${r}) IS NOT NULL`),
        ...REQUIRED_FUNCTIONS.map((fn) => sql`to_regprocedure(${fn}) IS NOT NULL`),
      ],
      sql` AND `,
    )
    const [row] = executeRows<{ ok: boolean }>(await withTimeout(db.execute(sql`SELECT (${names}) AS ok`)))
    if (!row?.ok) return respond({ status: "not_ready", database: "ok", schema: "behind", timestamp }, 503)
  } catch {
    return respond({ status: "not_ready", database: "ok", schema: "unknown", timestamp }, 503)
  }
  return respond({ status: "ready", database: "ok", schema: "ok", timestamp }, 200)
}
