import { NextResponse } from "next/server"
import { sql } from "drizzle-orm"
import { serverEnv } from "@/config/server"
import { getDb } from "@/db"
import { ensureIdentityKeyProvisioned, probeIdentityVerification } from "@/db/rls"
import { featureSchemaStatus, type FeatureSchema } from "@/db/schema-requirements"
import { aiHealth, type AiHealth } from "@/lib/assistant/openrouter"
import { emailHealth, type EmailConfigProblem, type EmailHealth } from "@/lib/email"

// The app pool is max 1 socket per instance on Vercel, so an unauthenticated health poller must never be
// able to queue probe queries ahead of real traffic: results are cached (30s ready / 10s not-ready, so
// recovery still shows quickly), concurrent polls share one in-flight probe (single-flight), the probes run
// sequentially inside one transaction, and a hard timeout answers 503 JSON instead of hanging or 500 HTML.
const READY_CACHE_MS = 30_000
const NOT_READY_CACHE_MS = 10_000

type ReadyBody = {
  status: string
  database: string
  schema?: string
  features?: FeatureSchema
  identity?: "ok" | "misconfigured"
  ai?: AiHealth
  email?: EmailHealth
  emailProblems?: EmailConfigProblem[]
  timestamp: string
}
type ProbeResult = { status: number; body: ReadyBody }
let cached: { at: number; result: ProbeResult } | null = null
let inFlight: Promise<ProbeResult> | null = null

function timeoutMs(): number {
  const n = Number(serverEnv.HEALTH_DB_TIMEOUT_MS)
  return Number.isFinite(n) && n >= 50 && n <= 30_000 ? n : 4_000
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("Database health check timed out")), ms)
  })
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer))
}

async function probe(): Promise<ProbeResult> {
  const timestamp = new Date().toISOString()
  let phase: "database" | "schema" = "database"
  try {
    const { features, identityOk } = await withTimeout(
      getDb().transaction(async (tx) => {
        // Bound the probe server-side too: if the overall timeout abandons it while it waits for the single
        // pooled socket, the statements still die quickly once they run instead of holding the socket.
        await tx.execute(sql`SELECT set_config('statement_timeout', '3000', true)`)
        await tx.execute(sql`SELECT 1`)
        phase = "schema"
        const features = await featureSchemaStatus(tx)
        // RLS identity chain (TEST16): if PostgreSQL cannot verify our signed identity tokens
        // (identity_verification_keys row missing after a wipe, or key mismatch), every tenant
        // read/write is silently denied while membership resolution still succeeds. That state
        // must read not_ready, never "ready" — the app is unusable in it.
        const identityOk = await probeIdentityVerification(tx)
        return { features, identityOk }
      }),
      timeoutMs(),
    )
    let identity = identityOk
    if (!identity && (await ensureIdentityKeyProvisioned().catch(() => false))) {
      identity = await getDb().transaction((tx) => probeIdentityVerification(tx)).catch(() => false)
    }
    // Per-feature: vacancies needs 0052, team needs 0053, BD archive needs 0056 only. A pending
    // 0056 (bdArchive missing/no_access) is reported but never blocks readiness or the other features.
    const blocking = [features.core, features.vacancies, features.team]
    if (blocking.includes("missing"))
      return { status: 503, body: { status: "not_ready", database: "ok", schema: "behind", features, timestamp } }
    if (blocking.includes("no_access"))
      return { status: 503, body: { status: "not_ready", database: "ok", schema: "no_access", features, identity: identity ? "ok" : "misconfigured", timestamp } }
    if (!identity)
      return { status: 503, body: { status: "not_ready", database: "ok", schema: "ok", features, identity: "misconfigured", timestamp } }
    return { status: 200, body: { status: "ready", database: "ok", schema: "ok", features, identity: "ok", timestamp } }
  } catch {
    // Never leak internal details (host, role, password errors) and never throw: a failed probe is a 503.
    return phase === "database"
      ? { status: 503, body: { status: "not_ready", database: "unavailable", timestamp } }
      : { status: 503, body: { status: "not_ready", database: "ok", schema: "unknown", timestamp } }
  }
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
  let ai: AiHealth | undefined
  try {
    ai = aiHealth().status
  } catch {
    ai = undefined
  }
  // Email likewise never blocks readiness and is never probed (no provider call): "unconfigured" /
  // "misconfigured" (emailProblems names the Vercel variables to fix — names only, never values),
  // "configured_unverified", "ok", or "failing" from the last real send. Broken email used to be
  // invisible here while demo/reset mail silently never arrived.
  let email: EmailHealth | undefined
  let emailProblems: EmailConfigProblem[] | undefined
  try {
    ;({ status: email, problems: emailProblems } = emailHealth())
    if (!emailProblems.length) emailProblems = undefined
  } catch {
    email = undefined
    emailProblems = undefined
  }
  try {
    const ttl = cached?.result.status === 200 ? READY_CACHE_MS : NOT_READY_CACHE_MS
    if (!cached || Date.now() - cached.at >= ttl) {
      inFlight ??= probe()
        .then((result) => {
          cached = { at: Date.now(), result }
          return result
        })
        .finally(() => {
          inFlight = null
        })
      await inFlight
    }
    const { status, body } = cached!.result
    return NextResponse.json(
      { ...body, ai, email, emailProblems, timestamp: new Date().toISOString() },
      { status, headers: { "cache-control": "no-store" } },
    )
  } catch {
    return NextResponse.json(
      { status: "not_ready", database: "unavailable", ai, email, emailProblems, timestamp: new Date().toISOString() },
      { status: 503, headers: { "cache-control": "no-store" } },
    )
  }
}
