/**
 * One retry for a save that met a dead database connection.
 *
 * The first save after an idle spell is the cold path: on serverless the pooled socket is frozen with the function and the
 * pooler drops it, so the save's first statement fails on a dead connection (often after a long wait) and staff saw
 * "The server is busy" on a perfectly valid form. The driver discards a dead socket, so ONE immediate retry runs on a fresh
 * connection. A transaction on a dead socket cannot have committed unless the drop hit COMMIT itself; manual entry then
 * meets its duplicate gate (same phone / e-mail) on the retry instead of silently saving twice.
 */

/** Driver/pooler codes of a connection that died before or while the work ran (postgres.js word codes, Node socket codes). */
const STALE_CONNECTION_CODES = new Set([
  "CONNECT_TIMEOUT",
  "CONNECTION_CLOSED",
  "CONNECTION_DESTROYED",
  "CONNECTION_ENDED",
  "ECONNRESET",
  "ETIMEDOUT",
  "EPIPE",
])

export function isStaleConnectionError(error: unknown): boolean {
  let e: unknown = error
  for (let depth = 0; depth < 3 && e && typeof e === "object"; depth++) {
    const code = (e as { code?: unknown }).code
    if (typeof code === "string" && STALE_CONNECTION_CODES.has(code)) return true
    e = (e as { cause?: unknown }).cause
  }
  return false
}

export async function withStaleConnectionRetry<T>(run: () => Promise<T>, label = "save"): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (!isStaleConnectionError(error)) throw error
    console.warn(`[db] stale database connection on ${label}; retrying once on a fresh connection`)
    return run()
  }
}
