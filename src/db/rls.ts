/**
 * Authenticated database context for Row-Level Security.
 *
 * Every Business Development query runs inside a transaction whose FIRST statement is
 *   select set_config('app.user_id', <verified session user id>, true)
 * The `true` makes the setting transaction-local: PostgreSQL discards it at COMMIT/ROLLBACK, so a pooled
 * connection can never carry one user's identity into another request. The id comes only from the verified
 * Better Auth session (see withUserContext callers), never from form/client input. The user's ROLE is looked up
 * inside PostgreSQL (app_user_role()), not passed in. See drizzle/0006_bd_rls_policies.sql.
 *
 * Fail closed: outside a context, getUserDb() throws; with no/invalid id the policies deny everything.
 */
import { AsyncLocalStorage } from "node:async_hooks"
import { sql } from "drizzle-orm"
import { getDb, type Tx } from "./index"

type Store = { tx: Tx; userId: string }
const als = new AsyncLocalStorage<Store>()

export async function withUserContext<T>(userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (typeof userId !== "string" || !userId.trim()) throw new Error("A verified user is required for database access.")
  const current = als.getStore()
  if (current) {
    // Nested call: reuse the open transaction (Drizzle nested transactions become savepoints). Never switch identity.
    if (current.userId !== userId) throw new Error("Database user context conflict.")
    return fn(current.tx)
  }
  return getDb().transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.user_id', ${userId}, true)`)
    return als.run({ tx, userId }, () => fn(tx))
  })
}

/** The transaction carrying the verified user context. Throws when called outside withUserContext. */
export function getUserDb(): Tx {
  const store = als.getStore()
  if (!store) throw new Error("No authenticated database context: wrap this call with withUserContext().")
  return store.tx
}
