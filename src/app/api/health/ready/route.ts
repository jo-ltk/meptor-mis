import { NextResponse } from "next/server"
import { sql } from "drizzle-orm"
import { getDb } from "@/db"
import { featureSchemaStatus, type FeatureSchema } from "@/db/schema-requirements"
import { aiHealth, type AiHealth } from "@/lib/assistant/openrouter"

const DB_TIMEOUT_MS = 3000
// Cache the probe briefly so unauthenticated polling cannot hammer the DB.
type ReadyBody = { status: string; database: string; schema?: string; features?: FeatureSchema; ai?: AiHealth; timestamp: string }
let cached: { at: number; status: number; body: ReadyBody } | null = null

function withTimeout<T>(p: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("Database health check timed out")), DB_TIMEOUT_MS)
  })
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer))
}

/**
 * Readiness probe: verifies database connectivity and per-feature schema readiness (core, vacancies/0052,
 * team/0053; BD archive/0056 is reported but optional). "missing" = migration not applied; "no_access" =
 * applied but the runtime role lacks the grant. Never exposes internal details beyond those statuses.
 */
export async function GET() {
  // AI status never affects readiness and is never probed here (no provider call per health request): "unconfigured" (no key),
  // "configured_unverified" (key set, no real call yet on this instance), or the outcome of the last real assistant call
  // ("ok" / "busy" / "misconfigured"). A key alone is never reported as working.
  const ai = aiHealth().status
  if (cached && Date.now() - cached.at < 10_000) return NextResponse.json({ ...cached.body, ai }, { status: cached.status })
  const respond = (body: ReadyBody, status: number) => {
    if (status === 200) cached = { at: Date.now(), status, body } // never cache failures: recovery must show immediately
    return NextResponse.json({ ...body, ai }, { status })
  }
  const timestamp = new Date().toISOString()
  const db = getDb()
  try {
    await withTimeout(db.execute(sql`SELECT 1`))
  } catch {
    return respond({ status: "not_ready", database: "unavailable", timestamp }, 503)
  }
  let features: FeatureSchema
  try {
    features = await withTimeout(featureSchemaStatus(db))
  } catch {
    return respond({ status: "not_ready", database: "ok", schema: "unknown", timestamp }, 503)
  }
  // Per-feature: vacancies needs 0052, team needs 0053, BD archive needs 0056 only. A pending
  // 0056 (bdArchive missing/no_access) is reported but never blocks readiness or the other features.
  const blocking = [features.core, features.vacancies, features.team]
  if (blocking.includes("missing")) return respond({ status: "not_ready", database: "ok", schema: "behind", features, timestamp }, 503)
  if (blocking.includes("no_access")) return respond({ status: "not_ready", database: "ok", schema: "no_access", features, timestamp }, 503)
  return respond({ status: "ready", database: "ok", schema: "ok", features, timestamp }, 200)
}
