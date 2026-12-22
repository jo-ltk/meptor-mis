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
 * employer entry finds the record its first attempt saved by submission id (submission-id.ts), BD
 * saves carry submission keys / content checks, and income create is content-idempotent. So a retry never
 * silently duplicates; worst case it returns the duplicate warning for staff to confirm.
 *
 * Backoff: 3 retries after ~0.3s / 0.9s / 2s (+ jitter so simultaneous saves do not retry in lockstep and
 * re-fill the pool together). Total added wait stays inside the form's save budget; a genuinely down
 * database still surfaces the honest "server is busy" message after the last attempt.
 */

import { AsyncLocalStorage } from "node:async_hooks"
import { transientKind } from "@/lib/db-transient"
import { saveTimeLeft } from "@/lib/save-deadline"

/** True when re-running the same save after a short pause can plausibly succeed (which failures count: db-transient.ts). */
export function isTransientDbError(error: unknown): boolean {
  return transientKind(error) !== null
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Retry delays (ms) before attempts 2–4. Exported for tests. */
export const DB_RETRY_DELAYS_MS = [300, 900, 2000]

/**
 * Retries are nested (membership lookup, organisation transaction, action), and nested retries multiply: a page without a save deadline
 * could keep trying for minutes behind its skeleton. All layers share one limit, counted from the first failure.
 */
export const RETRY_WINDOW_MS = 4_000
const retryWindow = new AsyncLocalStorage<{ endsAt: number | null }>()

export function withTransientDbRetry<T>(run: () => Promise<T>, label = "save", delaysMs: number[] = DB_RETRY_DELAYS_MS): Promise<T> {
  const shared = retryWindow.getStore()
  if (shared) return attempts(run, label, delaysMs, shared)
  const own = { endsAt: null }
  return retryWindow.run(own, () => attempts(run, label, delaysMs, own))
}

async function attempts<T>(run: () => Promise<T>, label: string, delaysMs: number[], limit: { endsAt: number | null }): Promise<T> {
  let lastError: unknown
  for (let attempt = 0; attempt <= delaysMs.length; attempt++) {
    try {
      return await run()
    } catch (error) {
      lastError = error
      if (!isTransientDbError(error) || attempt === delaysMs.length) throw error
      const wait = delaysMs[attempt] + Math.floor(Math.random() * 200)
      // Nested retries multiply; a save with a deadline stops retrying once there is no time left for another try.
      const left = saveTimeLeft()
      if (left !== null && left < wait + 500) throw error
      limit.endsAt ??= Date.now() + RETRY_WINDOW_MS
      if (Date.now() + wait > limit.endsAt) throw error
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

/** The connection itself failed (pool full, dropped, refused), as opposed to a lock clash. */
export function isStaleConnectionError(error: unknown): boolean {
  return transientKind(error) === "unavailable"
}
