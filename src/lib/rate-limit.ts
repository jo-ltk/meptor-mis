import "server-only"
/**
 * Phase 9.1 remediation — app-wide rate limiting.
 * Database-backed atomic counters (works on serverless; not in-memory only).
 * No caller-supplied identity; key is namespaced by trusted inputs (user id / IP / org id passed by caller from server context).
 * Does NOT interfere with Razorpay webhook retries (webhook route is exempt at call sites; it has its own DB idempotency).
 */
import { sql } from "drizzle-orm"
import { serverEnv } from "@/config/server"
import { getDb } from "@/db"
import { visitorIpHeaders } from "@/lib/hosting"

export type RateLimitResult = { allowed: boolean; remaining: number; retryAfterSeconds: number; resetAt: Date }

export class RateLimitedError extends Error {
  retryAfterSeconds: number
  constructor(retryAfterSeconds: number, message = "Too many requests. Please slow down.") {
    super(message)
    this.name = "RateLimitedError"
    this.retryAfterSeconds = retryAfterSeconds
  }
}

/**
 * @param key trusted namespaced key, e.g. `signin:ip:1.2.3.4`, `export:user:<id>:<org>`, `invite:user:<id>`. Never raw caller user id un-namespaced.
 * @param limit max hits per window
 * @param windowSeconds window length
 */
export async function rateLimit(key: string, limit: number, windowSeconds: number): Promise<RateLimitResult> {
  const k = String(key).slice(0, 400)
  const now = new Date()
  const windowStart = new Date(now.getTime() - windowSeconds * 1000)
  // Atomic upsert: if existing window expired, reset; else increment.
  const res = await getDb().execute(sql`
    INSERT INTO public.app_rate_limits (key, count, window_start)
    VALUES (${k}, 1, ${now.toISOString()})
    ON CONFLICT (key) DO UPDATE SET
      count = CASE WHEN public.app_rate_limits.window_start <= ${windowStart.toISOString()} THEN 1 ELSE public.app_rate_limits.count + 1 END,
      window_start = CASE WHEN public.app_rate_limits.window_start <= ${windowStart.toISOString()} THEN ${now.toISOString()} ELSE public.app_rate_limits.window_start END
    RETURNING count, window_start
  `)
  const rows = (Array.isArray(res) ? res : ((res as { rows?: unknown[] }).rows ?? [])) as Array<{
    count: number
    window_start: string | Date
  }>
  const row = rows[0]
  const count = Number(row?.count ?? 1)
  const ws = new Date(row?.window_start ?? now)
  const resetAt = new Date(ws.getTime() + windowSeconds * 1000)
  const allowed = count <= limit
  const retryAfterSeconds = allowed ? 0 : Math.max(1, Math.ceil((resetAt.getTime() - now.getTime()) / 1000))
  return { allowed, remaining: Math.max(0, limit - count), retryAfterSeconds, resetAt }
}

export async function enforceRateLimit(key: string, limit: number, windowSeconds: number): Promise<RateLimitResult> {
  const r = await rateLimit(key, limit, windowSeconds)
  if (!r.allowed) throw new RateLimitedError(r.retryAfterSeconds)
  return r
}

/** Route-handler helper: a ready 429 response when the caller is over the limit, otherwise null. Keys must be built from server-side identity. */
export async function rateLimitedResponse(key: string, limit: number, windowSeconds: number): Promise<Response | null> {
  const r = await rateLimit(key, limit, windowSeconds)
  if (r.allowed) return null
  return Response.json(
    { error: "Too many requests. Please slow down and try again shortly." },
    { status: 429, headers: { "retry-after": String(r.retryAfterSeconds), "cache-control": "no-store" } },
  )
}

/** The visitor's address, from the headers the host itself sets (hosting.ts). */
export function clientIp(headers: Headers | { get(name: string): string | null }): string {
  for (const name of visitorIpHeaders(serverEnv)) {
    const ip = headers.get(name)?.split(",")[0].trim()
    if (ip) return ip
  }
  return "unknown"
}
