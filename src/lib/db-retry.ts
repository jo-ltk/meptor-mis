/**
 * Auto-retry for a save that met a transient database/pool failure.
 *
 * The Supabase session pool is small (15 backends per role) and every warm serverless instance pins one
 * socket, so under a burst a save can meet a full pool (EMAXCONNSESSION / XX000), a dropped socket, or a
 * deadlock — and staff saw "The server is busy right now, so nothing was saved" on a perfectly valid form,
 * then had to press Save again themselves. Those failures are transient by nature: the transaction rolled
 * back, so re-running the whole save a moment later is safe and usually succeeds once a backend frees up.
 *
 * Idempotency on the rare commit-drop (connection dies exactly at COMMIT, row actually saved): candidate /
 * employer entry meets its duplicate gate (same phone / e-mail) on the retry instead of saving twice, BD
 * saves carry submission keys / content checks, and income create is content-idempotent. So a retry never
 * silently duplicates; worst case it returns the duplicate warning for staff to confirm.
 *
 * Backoff: 3 retries after ~0.3s / 0.9s / 2s (+ jitter so simultaneous saves do not retry in lockstep and
 * re-fill the pool together). Total added wait stays inside the form's save budget; a genuinely down
 * database still surfaces the honest "server is busy" message after the last attempt.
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

/**
 * Postgres SQLSTATEs that mean "try again in a moment", not "your data is wrong":
 * pool exhaustion, connection failure/shutdown, serialization/deadlock, lock wait gave up.
 * Deliberately NOT 57014 (statement timeout — retrying a too-slow statement just repeats the wait)
 * and never constraint/permission codes (23505, 42501, …), which a retry cannot fix.
 */
const TRANSIENT_SQLSTATES = new Set([
  "XX000", // internal_error: pooler session limit (EMAXCONNSESSION) surfaces as this
  "53300", // too_many_connections
  "08000", // connection_exception
  "08001", // sqlclient_unable_to_establish_sqlconnection
  "08003", // connection_does_not_exist
  "08004", // sqlserver_rejected_establishment_of_sqlconnection
  "08006", // connection_failure
  "57P01", // admin_shutdown: pooler dropped the connection mid-save
  "57P02", // crash_shutdown
  "57P03", // cannot_connect_now
  "40001", // serialization_failure
  "40P01", // deadlock_detected
  "55P03", // lock_not_available
])

function errorCodes(error: unknown): string[] {
  const codes: string[] = []
  let e: unknown = error
  for (let depth = 0; depth < 4 && e && typeof e === "object"; depth++) {
    const code = (e as { code?: unknown }).code
    if (typeof code === "string") codes.push(code)
    e = (e as { cause?: unknown }).cause
  }
  return codes
}

export function isStaleConnectionError(error: unknown): boolean {
  return errorCodes(error).some((code) => STALE_CONNECTION_CODES.has(code))
}

/** True when re-running the same save after a short pause can plausibly succeed. */
export function isTransientDbError(error: unknown): boolean {
  return errorCodes(error).some((code) => STALE_CONNECTION_CODES.has(code) || TRANSIENT_SQLSTATES.has(code))
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Retry delays (ms) before attempts 2–4. Exported for tests. */
export const DB_RETRY_DELAYS_MS = [300, 900, 2000]

export async function withTransientDbRetry<T>(
  run: () => Promise<T>,
  label = "save",
  delaysMs: number[] = DB_RETRY_DELAYS_MS,
): Promise<T> {
  let lastError: unknown
  for (let attempt = 0; attempt <= delaysMs.length; attempt++) {
    try {
      return await run()
    } catch (error) {
      lastError = error
      if (!isTransientDbError(error) || attempt === delaysMs.length) throw error
      const wait = delaysMs[attempt] + Math.floor(Math.random() * 200)
      console.warn(`[db] transient database failure on ${label} (attempt ${attempt + 1}); retrying in ${wait}ms`)
      await sleep(wait)
    }
  }
  throw lastError
}

/** Back-compat name: existing call sites get the full transient retry, not just stale-socket. */
export async function withStaleConnectionRetry<T>(run: () => Promise<T>, label = "save"): Promise<T> {
  return withTransientDbRetry(run, label)
}
