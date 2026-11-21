/**
 * Authenticated database context for Row-Level Security.
 *
 * RLS queries run inside a transaction whose first statement installs a short-lived
 * server-signed identity token with transaction-local scope. PostgreSQL independently
 * verifies its HMAC using a key unavailable to meptor_app; role and banned status are
 * then looked up in the user table. The legacy app.user_id setting is not trusted.
 * See drizzle/0013_verified_identity_recruitment_rls.sql.
 *
 * Fail closed: outside a context, getUserDb() throws; with no/invalid id the policies deny everything.
 */
import { AsyncLocalStorage } from "node:async_hooks"
import { SignJWT } from "jose"
import { sql } from "drizzle-orm"
import { getDb, withScopedTransaction, type Tx } from "./index"

type Store = { tx: Tx; userId: string }
const TX_STATEMENT_TIMEOUT = "25s"
const TX_IDLE_TIMEOUT = "30s"
const als = new AsyncLocalStorage<Store>()

async function createIdentityToken(userId: string) {
  const hex = process.env.DATABASE_IDENTITY_HMAC_KEY
  if (!hex || !/^[a-fA-F0-9]{64,}$/.test(hex) || hex.length % 2 !== 0) {
    throw new Error("DATABASE_IDENTITY_HMAC_KEY must be a server-only hex key of at least 32 bytes.")
  }
  const now = Math.floor(Date.now() / 1000)
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256", typ: "JWT", kid: process.env.DATABASE_IDENTITY_KEY_ID || "v1" })
    .setIssuer("meptor-mis")
    .setAudience("meptor-mis-db")
    .setSubject(userId)
    .setIssuedAt(now)
    .setExpirationTime(now + 120)
    .sign(new Uint8Array(Buffer.from(hex, "hex")))
}

export async function withUserContext<T>(userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (typeof userId !== "string" || !userId.trim()) throw new Error("A verified user is required for database access.")
  const current = als.getStore()
  if (current) {
    // Nested call: reuse the open transaction (Drizzle nested transactions become savepoints). Never switch identity.
    if (current.userId !== userId) throw new Error("Database user context conflict.")
    return fn(current.tx)
  }
  const token = await createIdentityToken(userId)
  return getDb().transaction(async (tx) => {
    // Transaction-local (third argument true): identity plus guard rails. If a serverless function is frozen or a query
    // runs away mid-transaction, PostgreSQL ends it instead of holding row locks (invoices/payments FOR UPDATE) and the
    // pinned pooler connection indefinitely. Works with any pooler mode and needs no role-level setting.
    await tx.execute(sql`select set_config('app.identity_token', ${token}, true), set_config('statement_timeout', ${TX_STATEMENT_TIMEOUT}, true), set_config('idle_in_transaction_session_timeout', ${TX_IDLE_TIMEOUT}, true)`)
    return withScopedTransaction(tx, () => als.run({ tx, userId }, () => fn(tx)))
  })
}

/** The transaction carrying the verified user context. Throws when called outside withUserContext. */
export function getUserDb(): Tx {
  const store = als.getStore()
  if (!store) throw new Error("No authenticated database context: wrap this call with withUserContext().")
  return store.tx
}
