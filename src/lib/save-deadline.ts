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
import { discardDbConnection } from "@/db"
import { BusinessRuleError } from "@/lib/business-development/rules"

/** Below the 10 seconds staff are asked to wait at most, with room for the request itself. */
export const SAVE_DEADLINE_MS = 8_000

const store = new AsyncLocalStorage<{ endsAt: number }>()

export class SaveDeadlineError extends BusinessRuleError {
  constructor(message = "Saving took too long, so it was stopped. Your entries are still here. Press Save again: the same entry is never saved twice.") {
    super(message)
    this.name = "SaveDeadlineError"
  }
}

/** Milliseconds left for the running save, or null when it has no deadline. */
export function saveTimeLeft(): number | null {
  const current = store.getStore()
  return current ? current.endsAt - Date.now() : null
}

export async function withSaveDeadline<T>(run: () => Promise<T>, { ms = SAVE_DEADLINE_MS, message }: { ms?: number; message?: string } = {}): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const work = store.run({ endsAt: Date.now() + ms }, run)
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
