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
import { ConnectionStalledError, firstAnswer, getDb, withScopedTransaction, type Tx } from "./index"
import { serverEnv } from "@/config/server"
import { onVercel } from "@/lib/hosting"
import { answerLimit, assertSaveInTime, saveTimeLeft } from "@/lib/save-deadline"

type Store = { tx: Tx; userId: string; orgId: string | null }
const TX_STATEMENT_TIMEOUT_MS = 25_000
const TX_LOCK_TIMEOUT_MS = 10_000

/** A save with a deadline (save-deadline.ts) must not keep running, or keep waiting for a lock, after its form was answered. */
export function transactionLimits(left: number | null = saveTimeLeft()) {
  const cap = (ms: number) => `${left === null ? ms : Math.min(ms, Math.max(1, Math.round(left)))}ms`
  return { statement: cap(TX_STATEMENT_TIMEOUT_MS), lock: cap(left === null ? TX_LOCK_TIMEOUT_MS : 4_000) }
}
const TX_IDLE_TIMEOUT = "30s"
/**
 * Session-level (not transaction-local) idle limit for the pooled connection, Vercel only. A suspended serverless instance
 * cannot run its client idle timer, so its socket keeps a Supavisor session slot (pool_size 15) until the platform reaps
 * it; during a deploy rollover old and new instances then fill the pool (EMAXCONNSESSION). PostgreSQL ends such a session
 * after this long idle, freeing the slot. "0" (off) elsewhere; longer than the client idle_timeout in src/db/index.ts.
 */
export function sessionIdleTimeout(env: Record<string, string | undefined> = serverEnv) {
  return onVercel(env) ? "45s" : "0"
}
/** Shared by every bundle, for the same reason as the open transaction in ./index.ts. */
const als = ((globalThis as unknown as { __misUserContext?: AsyncLocalStorage<Store> }).__misUserContext ??= new AsyncLocalStorage<Store>())

/** Same throw-away key as the demo/e2e/pg profiles in scripts/with-env.mjs. Never valid for a real PostgreSQL database. */
const LOCAL_PGLITE_IDENTITY_KEY = "79c6625a68e0230944f4e2d95eed936a7579091d66ee67cb66923e398baf09c1"

/**
 * The identity signing key. A local PGlite database never verifies the token (drizzle/0013 makes app_verified_claims()
 * return NULL there; PGlite runs as superuser), so plain `pnpm dev` on PGlite outside production may fall back to the
 * throw-away key. Real PostgreSQL, and anything in production mode, still requires a configured key and fails closed.
 */
export function resolveIdentityKey(env: Record<string, string | undefined> = serverEnv): string {
  const hex = env.DATABASE_IDENTITY_HMAC_KEY
  if (hex && /^[a-fA-F0-9]{64,}$/.test(hex) && hex.length % 2 === 0) return hex
  const localPglite = (env.DATABASE_URL ?? "pglite:").startsWith("pglite:") && env.NODE_ENV !== "production"
  if (!hex && localPglite) return LOCAL_PGLITE_IDENTITY_KEY
  throw new Error("DATABASE_IDENTITY_HMAC_KEY must be a server-only hex key of at least 32 bytes.")
}

async function createIdentityToken(userId: string, orgId?: string | null) {
  const hex = resolveIdentityKey()
  const now = Math.floor(Date.now() / 1000)
  return new SignJWT(orgId ? { org_id: orgId } : {})
    .setProtectedHeader({ alg: "HS256", typ: "JWT", kid: serverEnv.DATABASE_IDENTITY_KEY_ID || "v1" })
    .setIssuer("meptor-mis")
    .setAudience("meptor-mis-db")
    .setSubject(userId)
    .setIssuedAt(now)
    .setExpirationTime(now + 120)
    .sign(new Uint8Array(Buffer.from(hex, "hex")))
}

/**
 * Self-test for the RLS identity chain: sign a probe token exactly as withUserContext does and ask
 * PostgreSQL to verify it. Returns false when the database cannot verify our tokens — e.g. the
 * identity_verification_keys row was wiped (TEST16: a full data wipe truncated that table, so every
 * app_verified_claims() returned NULL and RLS silently denied all tenant rows while SECURITY DEFINER
 * membership resolution still worked: "No organisation", members 0, empty stages, permission errors).
 * The probe subject is not a real user; app_verified_claims checks only signature/iss/aud/exp.
 */
let identityOkUntil = 0
let identityRetryAt = 0
let identityInFlight: Promise<boolean> | null = null

/**
 * Auto-repair: if DB cannot verify tokens (key row wiped/mismatch) and env key present,
 * re-provision it — via SECURITY DEFINER function (0061) when applied, else direct upsert
 * (works when runtime role owns/has grant). No manual SQL/env copy. Cached/single-flight;
 * only runs while probe fails, secret never leaves server except into DB key table.
 */
export function ensureIdentityKeyProvisioned(): Promise<boolean> {
  const now = Date.now()
  if (now < identityOkUntil) return Promise.resolve(true)
  if (now < identityRetryAt) return Promise.resolve(false)
  identityInFlight ??= (async () => {
    try {
      const hex = resolveIdentityKey()
      const kid = serverEnv.DATABASE_IDENTITY_KEY_ID || "v1"
      const probe = () => getDb().transaction((tx) => probeIdentityVerification(tx))
      if (await probe()) { identityOkUntil = Date.now() + 600_000; return true }
      const attempts = [
        sql`SELECT public.app_provision_identity_key(${kid}, ${hex}) AS ok`,
        sql`INSERT INTO public.identity_verification_keys (key_id, secret) VALUES (${kid}, decode(${hex}, 'hex'))
            ON CONFLICT (key_id) DO UPDATE SET secret = EXCLUDED.secret`,
      ]
      for (const q of attempts) {
        try { await getDb().transaction(async (tx) => { await tx.execute(q) }) } catch { continue }
        if (await probe()) { identityOkUntil = Date.now() + 600_000; return true }
      }
      identityRetryAt = Date.now() + 60_000
      return false
    } catch { identityRetryAt = Date.now() + 60_000; return false }
  })().finally(() => { identityInFlight = null })
  return identityInFlight
}

export async function probeIdentityVerification(tx: Tx): Promise<boolean> {
  try {
    const token = await createIdentityToken("health-probe")
    const res = await tx.execute(
      sql`SELECT set_config('app.identity_token', ${token}, true), public.app_verified_claims() IS NOT NULL AS ok`,
    )
    const rows = (Array.isArray(res) ? res : ((res as { rows?: unknown[] }).rows ?? [])) as { ok?: boolean }[]
    return rows[0]?.ok === true
  } catch {
    return false
  }
}

export function withUserContext<T>(userId: string, fn: (tx: Tx) => Promise<T>): Promise<T>
export function withUserContext<T>(userId: string, orgId: string, fn: (tx: Tx) => Promise<T>): Promise<T>
export async function withUserContext<T>(
  userId: string,
  orgIdOrFn: string | ((tx: Tx) => Promise<T>),
  maybeFn?: (tx: Tx) => Promise<T>,
): Promise<T> {
  if (typeof userId !== "string" || !userId.trim()) throw new Error("A verified user is required for database access.")
  const orgId = typeof orgIdOrFn === "string" ? orgIdOrFn : null
  const fn = typeof orgIdOrFn === "function" ? orgIdOrFn : maybeFn
  if (typeof orgIdOrFn === "string" && !orgIdOrFn.trim()) throw new Error("A valid organisation ID is required.")
  if (!fn) throw new Error("A transaction callback is required.")

  const current = als.getStore()
  if (current) {
    // Nested call: reuse the open transaction (Drizzle nested transactions become savepoints). Never switch identity.
    if (current.userId !== userId) throw new Error("Database user context conflict.")
    if (orgId !== null && current.orgId !== orgId) throw new Error("Database organisation context conflict.")
    return fn(current.tx)
  }
  const token = await createIdentityToken(userId, orgId)
  // Nothing may start, or commit, after the form was told that the save did not go through.
  assertSaveInTime()
  let abandoned = false
  let started!: () => void
  const answered = new Promise<void>((resolve) => (started = resolve))
  const open = () => getDb().transaction(async (tx) => {
    const limits = transactionLimits()
    // Transaction-local (third argument true, including idle_session_timeout — session-level state would leak
    // to the next client when the transaction pooler returns this backend to its pool): identity plus guard rails. If a serverless function is frozen or a query
    // runs away mid-transaction, PostgreSQL ends it instead of holding row locks (invoices/payments FOR UPDATE) and the
    // pinned pooler connection indefinitely. Works with any pooler mode and needs no role-level setting.
    // No JIT: PostgreSQL spent longer compiling a page's query (0.7 s for the business board) than running it.
    await tx.execute(
      sql`select set_config('app.identity_token', ${token}, true), set_config('statement_timeout', ${limits.statement}, true), set_config('lock_timeout', ${limits.lock}, true), set_config('idle_in_transaction_session_timeout', ${TX_IDLE_TIMEOUT}, true), set_config('idle_session_timeout', ${sessionIdleTimeout()}, true), set_config('jit', 'off', true)`,
    )
    // The caller gave up on this connection and runs the work again on another one: it must not run twice.
    if (abandoned) throw new ConnectionStalledError()
    started()
    const result = await withScopedTransaction(tx, () => als.run({ tx, userId, orgId }, () => fn(tx)))
    assertSaveInTime()
    return result
  })
  let work!: Promise<T>
  try {
    await firstAnswer("app", () => Promise.race([answered, (work = open())]), answerLimit())
  } catch (error) {
    abandoned = true
    throw error
  }
  return work
}

/** Active organisation ID in the current verified database context, or null when not bound to an org. */
export function getCurrentOrgId(): string | null {
  return als.getStore()?.orgId ?? null
}

/** Active organisation ID in the current verified database context. Throws when missing. */
export function requireCurrentOrgId(): string {
  const orgId = getCurrentOrgId()
  if (!orgId) throw new Error("No active organisation context: wrap this call with withActiveOrganisationContext().")
  return orgId
}

/** The transaction carrying the verified user context. Throws when called outside withUserContext. */
export function getUserDb(): Tx {
  const store = als.getStore()
  if (!store) throw new Error("No authenticated database context: wrap this call with withUserContext().")
  return store.tx
}

/** True inside withUserContext. Identity-less reads are denied by RLS and must never populate shared caches. */
export function hasVerifiedContext(): boolean {
  return als.getStore() !== undefined
}
