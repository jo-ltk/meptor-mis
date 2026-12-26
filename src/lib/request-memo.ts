/**
 * Request-scoped memo for page rendering.
 *
 * React cache() does not dedupe across the separate render passes of one request (the layout and the page are rendered
 * apart), so a page used to repeat the session, membership, module, licence and onboarding lookups – each one a full RLS
 * transaction (BEGIN, set_config, query, COMMIT). This memo is keyed by a request id that the proxy sets, plus the cookie
 * header, so an entry can never be shared between requests or users. Entries are dropped after 10 s.
 *
 * The proxy sets the id ONLY on GET requests that are not server actions (see src/proxy.ts), so anything that changes data
 * – server actions, POST/PUT/DELETE routes – always reads afresh, exactly as before. Without an id (tests, scripts, server
 * actions) `fn` simply runs.
 */
import "server-only"
import { headers } from "next/headers"
import { REQUEST_ID_HEADER } from "./request-id"

const entries = new Map<string, Promise<unknown>>()
/** The entries that have their answer. */
const known = new WeakMap<Promise<unknown>, unknown>()
const TTL_MS = 10_000

/** The memo scope of the current request, or null when memoising is not allowed (no request, a server action, no proxy id). */
export async function requestScope(): Promise<string | null> {
  try {
    const h = await headers()
    if (h.has("next-action")) return null
    const id = h.get(REQUEST_ID_HEADER)
    return id ? `${id}\n${h.get("cookie") ?? ""}` : null
  } catch {
    return null
  }
}

/** ttlMs: how long the entry is kept (default 10 s). Keep it short for large values such as the reporting engine; a miss only recomputes. */
export async function requestMemo<T>(
  name: string,
  parts: readonly string[],
  fn: () => Promise<T>,
  { ttlMs = TTL_MS }: { ttlMs?: number } = {},
): Promise<T> {
  const scope = await requestScope()
  if (!scope) return fn()
  const key = `${name}\n${parts.join("\n")}\n${scope}`
  let p = entries.get(key) as Promise<T> | undefined
  if (!p) {
    p = fn()
    entries.set(key, p)
    // A failed lookup is not remembered: the next caller in the request tries again.
    p.then(
      (value) => known.set(p!, value),
      () => entries.delete(key),
    )
    setTimeout(() => entries.delete(key), ttlMs).unref?.()
  }
  return p
}

/** The value, only if this request already has it. Never waits, so it is safe inside a transaction (waiting there can freeze: org-render-context.ts). */
export async function requestMemoKnown<T>(name: string, parts: readonly string[]): Promise<T | undefined> {
  const scope = await requestScope()
  const entry = scope ? entries.get(`${name}\n${parts.join("\n")}\n${scope}`) : undefined
  return entry && (known.get(entry) as T | undefined)
}

/** Records a value already known for this request (for example the same membership reached under another key). No-op without a scope. */
export async function requestMemoSeed<T>(name: string, parts: readonly string[], value: T): Promise<void> {
  const scope = await requestScope()
  if (!scope) return
  const key = `${name}\n${parts.join("\n")}\n${scope}`
  // A repaired/known value must replace a cached negative (null membership) from earlier in the request.
  entries.delete(key)
  const entry = Promise.resolve(value)
  known.set(entry, value)
  entries.set(key, entry)
  setTimeout(() => entries.delete(key), TTL_MS).unref?.()
}

/** Drops a memoised entry (e.g. a null membership) so the next caller re-reads instead of reusing a negative. */
export async function requestMemoDelete(name: string, parts: readonly string[]): Promise<void> {
  const scope = await requestScope()
  if (!scope) return
  entries.delete(`${name}\n${parts.join("\n")}\n${scope}`)
}
