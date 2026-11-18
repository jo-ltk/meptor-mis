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
