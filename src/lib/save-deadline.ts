/**
 * One hard limit for a whole save on the server.
 *
 * Every layer of a save retries by itself (membership lookup, organisation transaction, the action), and each layer can wait on
 * a dead socket or on a lock held by an abandoned transaction. Together they could keep a request open for minutes while the
 * form said "Saving…". Inside `withSaveDeadline` the retries stop when the time is up (db-retry.ts), PostgreSQL is told to end
 * the work by then (db/rls.ts), and the caller always gets an answer.
 *
 * Only for saves that are safe to repeat (submission key, "already archived"): work that was abandoned here may still commit.
 */
import { AsyncLocalStorage } from "node:async_hooks"
import { ConnectionStalledError, discardDbConnection, FIRST_ANSWER_MS } from "@/db"
import { BusinessRuleError } from "@/lib/business-development/rules"
import { SAVE_UNCONFIRMED_MESSAGE } from "@/lib/save-timeout"

/** Below the 10 seconds staff are asked to wait at most, with room for the request itself. */
export const SAVE_DEADLINE_MS = 8_000

const store = new AsyncLocalStorage<{ endsAt: number; repeat?: boolean }>()

export class SaveDeadlineError extends BusinessRuleError {
  constructor(message = SAVE_UNCONFIRMED_MESSAGE) {
    super(message)
    this.name = "SaveDeadlineError"
  }
}

/** Milliseconds left for the running save, or null when it has no deadline. */
export function saveTimeLeft(): number | null {
  const current = store.getStore()
  return current ? current.endsAt - Date.now() : null
}

/**
 * Called when a save transaction starts and just before it commits (db/rls.ts). Work that outlived its deadline is rolled back, so
 * "not saved" stays true: a candidate used to appear in the list right after the form had said it was not saved.
 */
export function assertSaveInTime() {
  const left = saveTimeLeft()
  if (left !== null && left <= 0) throw new SaveDeadlineError()
}

/** How long to wait for a connection's first answer: shorter in a save, so that one lost connection still leaves time to save on the next. */
export const answerLimit = () => (saveTimeLeft() === null ? FIRST_ANSWER_MS : 2_000)

/** True while a save runs for the second time: it must first look for the record the first run may have stored. */
export function isRepeatedSave(): boolean {
  return store.getStore()?.repeat === true
}

/** Each of the two attempts of a repeatable save. Both together stay below the 10 seconds staff are asked to wait at most. */
export const SAVE_ATTEMPT_MS = 4_500

/**
 * For saves that find their own earlier record (submission key): one that got no answer in time is run once more on a new connection. If
 * the first run did commit, the second returns its record, so the form hears "saved"; if not, it is saved now.
 */
export async function withRepeatableSave<T>(run: () => Promise<T>, { ms = SAVE_ATTEMPT_MS }: { ms?: number } = {}): Promise<T> {
  try {
    return await withSaveDeadline(run, { ms })
  } catch (error) {
    // No answer in time, or a dead connection with no time left for the retry inside the first run.
    if (!(error instanceof SaveDeadlineError) && !(error instanceof ConnectionStalledError)) throw error
    console.warn("[db] a save got no answer in time; running it again on a new connection")
    return withSaveDeadline(run, { ms, repeat: true })
  }
}

export async function withSaveDeadline<T>(
  run: () => Promise<T>,
  { ms = SAVE_DEADLINE_MS, message, repeat = false }: { ms?: number; message?: string; repeat?: boolean } = {},
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const work = store.run({ endsAt: Date.now() + ms, repeat }, run)
  work.catch(() => {}) // after the deadline nobody is listening any more
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      // The instance has one database socket. If it is the thing that hangs, the next attempt must not queue behind it.
      discardDbConnection()
      reject(new SaveDeadlineError(message))
    }, ms)
  })
  try {
    return await Promise.race([work, deadline])
  } finally {
    clearTimeout(timer)
  }
}
