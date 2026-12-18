import { NextResponse } from "next/server"
import { sql } from "drizzle-orm"
import { getDb } from "@/db"
import { executeRows, REQUIRED_RELATIONS } from "@/db/schema-requirements"

const DB_TIMEOUT_MS = 3000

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
  const timestamp = new Date().toISOString()
  const db = getDb()
  try {
    await withTimeout(db.execute(sql`SELECT 1`))
  } catch {
    return NextResponse.json({ status: "not_ready", database: "unavailable", timestamp }, { status: 503 })
  }
  try {
    const names = sql.join(
      REQUIRED_RELATIONS.map((r) => sql`to_regclass(${r}) IS NOT NULL`),
      sql` AND `,
    )
    const [row] = executeRows<{ ok: boolean }>(await withTimeout(db.execute(sql`SELECT (${names}) AS ok`)))
    if (!row?.ok) return NextResponse.json({ status: "not_ready", database: "ok", schema: "behind", timestamp }, { status: 503 })
  } catch {
    return NextResponse.json({ status: "not_ready", database: "ok", schema: "unknown", timestamp }, { status: 503 })
  }
  return NextResponse.json({ status: "ready", database: "ok", schema: "ok", timestamp }, { status: 200 })
}
