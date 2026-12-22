/**
 * Safety net for save buttons. A server action that never answers (dropped connection, a request stuck behind a busy
 * server) used to leave a dialog on "Saving..." for good, with no way out but a reload. After SAVE_TIMEOUT_MS the
 * form stops waiting, says so, and lets staff try again. The server still guards against duplicates (idempotency keys,
 * contact locks, version tokens), so a retry after a late success is refused rather than saved twice.
 */
export const SAVE_TIMEOUT_MS = 45_000

export const SAVE_TIMEOUT_MESSAGE =
  "Saving is taking much longer than usual, so this screen stopped waiting. The change may still have been saved: refresh the page to check before trying again."

/** For saves whose server side always answers within 8 s (save-deadline.ts): the browser gives up shortly after. */
export const FAST_SAVE_TIMEOUT_MS = 9_500
export const FAST_SAVE_TIMEOUT_MESSAGE =
  "The server did not answer in time. Your entries are still here. Press Save again: the same entry is never saved twice."
/** The server's own version of the same: it could not confirm the save within its limit (save-deadline.ts). */
export const SAVE_UNCONFIRMED_MESSAGE =
  "The server is slow right now and did not confirm this save. Your entries are still here. Press Save again: the same entry is never saved twice."
/** Heading for both: "not saved" would be a claim nobody has checked. */
export const SAVE_UNCONFIRMED_TITLE = "Save not confirmed yet"
export const isUnconfirmedSave = (message: string | null | undefined) =>
  message === SAVE_UNCONFIRMED_MESSAGE || message === FAST_SAVE_TIMEOUT_MESSAGE || message === SAVE_TIMEOUT_MESSAGE

export class SaveTimeoutError extends Error {
  constructor() {
    super(SAVE_TIMEOUT_MESSAGE)
    this.name = "SaveTimeoutError"
  }
}

/** True when the form carries a server dedupe key, so re-sending the same save cannot create a second record. */
export function hasIdempotentSaveKey(data: { get(name: string): unknown }): boolean {
  return Boolean(data.get("submissionKey") || data.get("idempotencyKey"))
}

/**
 * Save with timeout, but verify before reporting failure: a slow save often DID land (the response was just
 * late), and telling staff it failed made them re-enter records that already existed. When the first attempt
 * times out and the save is idempotent, `retry` re-sends it once — the server returns the already-saved
 * record (submission-retry / payment idempotency key) instead of duplicating, so a verified success shows
 * no error at all. Only a retry that also times out (or no retry) surfaces the timeout message.
 */
export async function withVerifiedSaveTimeout<T>(
  start: () => Promise<T>,
  retry: (() => Promise<T>) | null,
  ms: number = SAVE_TIMEOUT_MS,
  // The verify retry gets its own, usually longer, budget: it is a fresh request that must queue,
  // dedupe and answer, so giving it only the (short) first-attempt budget re-created the false
  // failure it exists to prevent (TEST12).
  retryMs: number = ms,
): Promise<T> {
  try {
    return await withSaveTimeout(start(), ms)
  } catch (e) {
    if (!(e instanceof SaveTimeoutError) || !retry) throw e
    try {
      return await withSaveTimeout(retry(), retryMs)
    } catch (retryError) {
      // A redirect / validation result from the retry is the verified status; a second timeout is not.
      if (retryError instanceof SaveTimeoutError) throw e
      throw retryError
    }
  }
}

/** Resolves or rejects like `work`, or rejects with SaveTimeoutError once `ms` pass first. The timer is always cleared. */
export async function withSaveTimeout<T>(work: Promise<T>, ms: number = SAVE_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new SaveTimeoutError()), ms)
  })
  try {
    return await Promise.race([work, timeout])
  } finally {
    clearTimeout(timer)
  }
}
