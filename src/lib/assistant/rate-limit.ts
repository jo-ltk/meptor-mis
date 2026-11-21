/** Basic in-memory sliding-window rate limit per user (per server process). */
const g = globalThis as unknown as { __misAssistantHits?: Map<string, number[]> }

export function rateLimit(key: string, limit = 12, windowMs = 60_000, now = Date.now()): { ok: true } | { ok: false; retryAfter: number } {
  const hits = (g.__misAssistantHits ??= new Map<string, number[]>())
  const recent = (hits.get(key) ?? []).filter((t: number) => now - t < windowMs)
  if (recent.length >= limit) {
    hits.set(key, recent)
    return { ok: false, retryAfter: Math.ceil((windowMs - (now - recent[0])) / 1000) }
  }
  recent.push(now)
  hits.set(key, recent)
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t: number) => now - t < windowMs)) hits.delete(k)
  return { ok: true }
}

/**
 * Database-backed fixed-window limit shared by every serverless instance. Uses the Better Auth rate_limit table through
 * the auth connection (the only role with access to it), with one atomic upsert per request. Keys are prefixed so they
 * never collide with Better Auth's own counters.
 */
export async function dbRateLimit(key: string, limit: number, windowMs: number, now = Date.now()): Promise<{ ok: true } | { ok: false; retryAfter: number }> {
  const { getAuthDb } = await import("@/db")
  const { sql } = await import("drizzle-orm")
  const id = `assistant:${key}`
  const result = await getAuthDb().execute(sql`
    insert into rate_limit (id, key, count, last_request) values (${id}, ${id}, 1, ${now})
    -- The primary key is the deterministic namespaced key. A unique-key conflict is impossible
    -- unless the table contains inconsistent rows; that must fail closed rather than overwrite one.
    on conflict (id) do update set
      count = case when rate_limit.last_request <= ${now - windowMs} then 1 else rate_limit.count + 1 end,
      last_request = case when rate_limit.last_request <= ${now - windowMs} then ${now} else rate_limit.last_request end
    returning count, last_request`)
  const row = (Array.isArray(result) ? result[0] : (result as { rows?: Record<string, unknown>[] }).rows?.[0]) as { count: number | string; last_request: number | string } | undefined
  const count = Number(row?.count ?? 0), start = Number(row?.last_request ?? now)
  if (count > limit) return { ok: false, retryAfter: Math.max(1, Math.ceil((start + windowMs - now) / 1000)) }
  return { ok: true }
}
