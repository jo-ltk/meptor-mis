import { NextResponse } from "next/server"
import { sql } from "drizzle-orm"
import { getDb } from "@/db"

const DB_TIMEOUT_MS = 3000

/** Readiness probe: verifies database connectivity without exposing internal details. */
export async function GET() {
  const timestamp = new Date().toISOString()
  try {
    const db = getDb()
    await Promise.race([
      db.execute(sql`SELECT 1`),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("Database health check timed out")), DB_TIMEOUT_MS),
      ),
    ])
    return NextResponse.json(
      {
        status: "ready",
        database: "ok",
        timestamp,
      },
      { status: 200 },
    )
  } catch {
    return NextResponse.json(
      {
        status: "not_ready",
        database: "unavailable",
        timestamp,
      },
      { status: 503 },
    )
  }
}
