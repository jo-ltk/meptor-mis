/**
 * Database client.
 *
 * DATABASE_URL decides the driver:
 *   pglite:./.data/pglite        → embedded PostgreSQL (PGlite) stored in a local folder (local development)
 *   pglite:memory                → in-memory PGlite (tests)
 *   postgres://… / postgresql://… → real PostgreSQL, e.g. Supabase (production)
 *
 * The client is a process-wide singleton (globalThis) so hot reloads and separate Next.js bundles
 * (instrumentation, routes) share one connection / one PGlite instance.
 */
import fs from "node:fs"
import path from "node:path"
import { AsyncLocalStorage } from "node:async_hooks"
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core"
import * as schema from "./schema"

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0]
export type DbOrTx = Db | Tx

type Holder = { db: Db; kind: "pglite" | "postgres"; close: () => Promise<void>; discard?: () => void; ready: Promise<void> }

const g = globalThis as unknown as { __misDb?: Holder; __misAuthDb?: Holder; __misWebhookDb?: Holder }
const scopedTransaction = new AsyncLocalStorage<Tx>()

/** Run all getDb() calls in the callback on the already-authenticated transaction. */
export function withScopedTransaction<T>(tx: Tx, fn: () => Promise<T>): Promise<T> {
  return scopedTransaction.run(tx, fn)
}

export function runtimeDatabaseUrl(url: string | undefined, env: Record<string, string | undefined> = process.env): string | undefined {
  if (!url || env.VERCEL !== "1" || env.DATABASE_POOLER_PORT_TRANSFORM === "off") return url
  try {
    const u = new URL(url)
    if ((u.protocol === "postgres:" || u.protocol === "postgresql:") && u.hostname.endsWith(".pooler.supabase.com") && (u.port === "5432" || u.port === "")) {
      u.port = "6543"
      return u.toString()
    }
  } catch {}
  return url
}

export function databaseUrl(): string {
  return runtimeDatabaseUrl(process.env.DATABASE_URL) || "pglite:./.data/pglite"
}

/**
 * PGlite is single-process: two processes opening the same folder would corrupt it. A small lock file
 * (pid) stops e.g. the seed script from running while the dev server is using the database.
 */
function acquireLock(dir: string) {
  const lock = path.join(path.dirname(dir), `.${path.basename(dir)}.lock`)
  try {
    const pid = Number(fs.readFileSync(lock, "utf8"))
    if (pid && pid !== process.pid) {
      let alive = false
      try {
        process.kill(pid, 0)
        alive = true
      } catch {}
      if (alive)
        throw new Error(`The local database ${dir} is in use by another process (pid ${pid}). Stop the dev server (or that script) first.`)
    }
  } catch (e) {
    if (e instanceof Error && e.message.startsWith("The local database")) throw e
  }
  fs.writeFileSync(lock, String(process.pid))
  const release = () => {
    try {
      if (fs.readFileSync(lock, "utf8") === String(process.pid)) fs.unlinkSync(lock)
    } catch {}
  }
  process.once("exit", release)
}

export type PoolerMode = "transaction" | "session" | "direct"

/**
 * Which Supabase pooler mode a connection URL points at, from its port/host alone (no I/O, never logs the URL):
 * port 6543 is Supavisor transaction mode, a *.pooler.supabase.com host on 5432 is session mode, anything else
 * (db.<ref>.supabase.co, localhost, a self-hosted Postgres) is a direct connection. Unparseable / PGlite URLs
 * are "direct" so local development keeps the conservative defaults below.
 */
export function poolerMode(url: string | undefined): PoolerMode {
  if (!url) return "direct"
  try {
    const u = new URL(url)
    if (u.port === "6543") return "transaction"
    if (u.hostname.endsWith(".pooler.supabase.com")) return "session"
    return "direct"
  } catch {
    return "direct"
  }
}

/** The connection URL a pool kind will actually open, so its pooler mode can be detected before connecting. */
export function databaseUrlFor(kind: "app" | "auth" | "webhook", env: Record<string, string | undefined> = process.env) {
  return runtimeDatabaseUrl(kind === "auth" ? env.AUTH_DATABASE_URL : kind === "webhook" ? env.WEBHOOK_DATABASE_URL : env.DATABASE_URL, env)
}

/**
 * Pool size per serverless instance, aware of the pooler mode the URL points at:
 * - transaction (6543): backends are only pinned for one transaction and the pooler accepts ~200 clients
 *   (vs pool_size 15 pinned backends in session mode), which is what stops "server busy" under serverless
 *   bursts. Kept at 1 socket per instance anyway: Postgres.js pipelines concurrent queries on a socket and
 *   Supavisor transaction mode can lose a pipelined Describe reply when it releases the backend, so fewer
 *   sockets + max_pipeline 1 (below) bounds that to at most one queued query, and every app save runs as
 *   sequential awaited statements inside one RLS transaction.
 * - session (5432 pooler): a client socket pins a backend until it closes, so 1 per role on Vercel (the pool is
 *   shared across warm instances; pool_size is per user+db+mode, so app/auth/webhook roles have separate
 *   ceilings but still sum toward Postgres max_connections), at most 2 elsewhere.
 * - direct/local: at most 3 (local PG test suites raise DATABASE_POOL_MAX and rely on a few sockets).
 */
export function poolMax(kind: "app" | "auth" | "webhook", env: Record<string, string | undefined> = process.env) {
  const raw = kind === "auth" ? env.AUTH_DATABASE_POOL_MAX : kind === "webhook" ? env.WEBHOOK_DATABASE_POOL_MAX : env.DATABASE_POOL_MAX
  const mode = poolerMode(databaseUrlFor(kind, env))
  const fallback = 1
  const n = Math.floor(Number(raw))
  const requested = Number.isFinite(n) && n >= 1 && n <= 20 ? n : fallback
  if (mode === "transaction") return Math.min(requested, env.VERCEL === "1" ? 1 : 2)
  if (env.VERCEL === "1") return 1
  return Math.min(requested, mode === "session" ? 2 : 3)
}

/** Statement timeout (ms): DATABASE_STATEMENT_TIMEOUT_MS overrides within 1s–60s; default 25s as before. */
export function statementTimeoutMs(env: Record<string, string | undefined> = process.env) {
  const n = Math.floor(Number(env.DATABASE_STATEMENT_TIMEOUT_MS))
  return Number.isFinite(n) && n >= 1_000 && n <= 60_000 ? n : 25_000
}

/**
 * Postgres.js options per pool, pure and unit-tested. The Supabase session pool is small (pool_size 15 per
 * role) and a session socket pins a backend until it closes, so on Vercel every value here is about giving
 * sockets back fast and failing fast instead of queueing behind a dead one:
 * - idle_timeout 3s: a frozen function cannot run the idle timer, but as soon as it thaws the stale socket is
 *   dropped instead of being reused (and warm instances stop pinning backends between bursts).
 * - max_lifetime 45s: rotate sockets regularly so a half-dead pooler connection cannot wedge an instance.
 * - connect_timeout 5s: a saturated pooler fails the request in seconds (retryable) instead of hanging it.
 * - connection timeouts are startup parameters: Supavisor accepts them (session mode forwards them;
 *   transaction mode ignores them), so they are safe either way and bound runaway statements / lock waits
 *   server-side where forwarded. 25s statement timeout matches the role-level setting already in production;
 *   it only kills statements that are already far beyond any interactive page budget.
 */
export function postgresPoolOptions(kind: "app" | "auth" | "webhook", env: Record<string, string | undefined> = process.env) {
  const vercel = env.VERCEL === "1"
  const mode = poolerMode(databaseUrlFor(kind, env))
  return {
    max: poolMax(kind, env),
    // Supabase transaction pooler (port 6543) does not support prepared statements: force them off there even
    // if DATABASE_PREPARE=true was left over from a session-mode deployment. Everywhere else they stay opt-in.
    prepare: mode !== "transaction" && env.DATABASE_PREPARE === "true",
    // Transaction pooler only: at most one query pipelined behind the active one. 0 would disable
    // pipelining entirely but also skips Postgres.js's transaction connection-reservation hook, breaking
    // every db.transaction() with UNSAFE_TRANSACTION; 1 keeps reservation working.
    ...(mode === "transaction" ? { max_pipeline: 1 } : {}),
    idle_timeout: vercel ? 3 : 60,
    max_lifetime: vercel ? 45 : 120,
    connect_timeout: 5,
    connection: {
      application_name: `meptor-${kind}`,
      statement_timeout: statementTimeoutMs(env),
      lock_timeout: 10_000,
      idle_in_transaction_session_timeout: 30_000,
    },
  }
}

/**
 * Opt-in SQL trace for performance work (MIS_QUERY_LOG=1): one "[sql]" line per statement, so the queries a page runs can be
 * counted. Off by default; statement text only, never parameter values.
 */
const queryLogger =
  process.env.MIS_QUERY_LOG === "1"
    ? { logQuery: (query: string) => console.log(`[sql] ${query.replace(/\s+/g, " ").slice(0, 160)}`) }
    : undefined

function createHolder(rawUrl: string, kind: "app" | "auth" | "webhook" = "app"): Holder {
  const url = runtimeDatabaseUrl(rawUrl) ?? rawUrl
  if (url.startsWith("pglite:")) {
    const target = url.slice("pglite:".length)
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { PGlite } = require("@electric-sql/pglite") as typeof import("@electric-sql/pglite")
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { drizzle } = require("drizzle-orm/pglite") as typeof import("drizzle-orm/pglite")
    let client: InstanceType<typeof PGlite>
    if (target === "memory" || target === "") {
      client = new PGlite()
    } else {
      const dir = path.resolve(/*turbopackIgnore: true*/ process.cwd(), target)
      fs.mkdirSync(dir, { recursive: true })
      acquireLock(dir)
      client = new PGlite(dir)
    }
    const db = drizzle({ client, schema, logger: queryLogger }) as unknown as Db
    return { db, kind: "pglite", close: () => client.close(), ready: client.waitReady }
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const postgres = require("postgres") as typeof import("postgres")
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { drizzle } = require("drizzle-orm/postgres-js") as typeof import("drizzle-orm/postgres-js")
  // Detect the pooler mode from the URL actually being opened, not from whichever env var happens to be set.
  const urlKey = kind === "auth" ? "AUTH_DATABASE_URL" : kind === "webhook" ? "WEBHOOK_DATABASE_URL" : "DATABASE_URL"
  const sql = postgres(url, postgresPoolOptions(kind, { ...process.env, [urlKey]: url }))
  const db = drizzle({ client: sql, schema, logger: queryLogger }) as unknown as Db
  return { db, kind: "postgres", close: () => sql.end(), discard: () => void sql.end({ timeout: 5 }).catch(() => {}), ready: Promise.resolve() }
}

function holder(): Holder {
  if (!g.__misDb) g.__misDb = createHolder(databaseUrl())
  return g.__misDb
}

/**
 * Connection used ONLY by Better Auth (user/session/account/verification). In production set AUTH_DATABASE_URL to the
 * restricted auth role (meptor_auth); it falls back to DATABASE_URL only in local dev / PGlite; production on PostgreSQL fails closed (assertAuthDatabaseUrl).
 */
/** Pure check, unit-tested: in production on real PostgreSQL, Better Auth must use its own restricted role. */
export function assertAuthDatabaseUrl(env: Record<string, string | undefined> = process.env): void {
  if (env.NODE_ENV !== "production" || env.NEXT_PHASE === "phase-production-build") return
  const dbUrl = env.DATABASE_URL ?? ""
  if (!dbUrl.startsWith("postgres://") && !dbUrl.startsWith("postgresql://")) return // local PGlite: no role separation
  const url = env.AUTH_DATABASE_URL
  if (!url || url === dbUrl) {
    throw new Error(
      "AUTH_DATABASE_URL must be configured for the dedicated auth role (meptor_auth) in production; refusing to fall back to DATABASE_URL.",
    )
  }
}

export function getAuthDb(): Db {
  assertAuthDatabaseUrl()
  const url = runtimeDatabaseUrl(process.env.AUTH_DATABASE_URL)
  if (!url || url === databaseUrl()) return getDb()
  if (url.startsWith("pglite:")) throw new Error("AUTH_DATABASE_URL must be a postgres:// URL.")
  if (!g.__misAuthDb) g.__misAuthDb = createHolder(url, "auth")
  return g.__misAuthDb.db
}

/**
 * Connection used ONLY by the Razorpay webhook route (billing). In production set WEBHOOK_DATABASE_URL to the
 * dedicated webhook role (meptor_webhook). It falls back to DATABASE_URL for local dev / PGlite only when no
 * dedicated URL is configured, so local behavior is unchanged; production must provide WEBHOOK_DATABASE_URL.
 */
export function getWebhookDb(): Db {
  const url = runtimeDatabaseUrl(process.env.WEBHOOK_DATABASE_URL)
  if (!url || url === databaseUrl()) {
    // Local dev / PGlite has no role separation; production requires a dedicated webhook role.
    if (process.env.NODE_ENV === "production") {
      throw new Error("WEBHOOK_DATABASE_URL must be configured for the dedicated webhook role in production.")
    }
    return getDb()
  }
  if (url.startsWith("pglite:")) throw new Error("WEBHOOK_DATABASE_URL must be a postgres:// URL.")
  if (!g.__misWebhookDb) g.__misWebhookDb = createHolder(url, "webhook")
  return g.__misWebhookDb.db
}

/** The shared database instance. */
export function getDb(): Db {
  const tx = scopedTransaction.getStore()
  if (tx) return tx as unknown as Db
  return holder().db
}

export function databaseKind() {
  return holder().kind
}

/**
 * Give up on the app connection of this instance: the next query opens a new one. Work still running on the old socket gets 5
 * seconds to finish; closing it makes PostgreSQL roll back whatever hung there and release its locks. No-op for PGlite.
 */
export function discardDbConnection() {
  const h = g.__misDb
  if (!h?.discard) return
  g.__misDb = undefined
  h.discard()
}

export async function closeDb() {
  if (g.__misWebhookDb) {
    const w = g.__misWebhookDb
    g.__misWebhookDb = undefined
    await w.close()
  }
  if (g.__misAuthDb) {
    const a = g.__misAuthDb
    g.__misAuthDb = undefined
    await a.close()
  }
  if (g.__misDb) {
    const h = g.__misDb
    g.__misDb = undefined
    await h.close()
  }
}

/** Replace the singleton (tests). */
export function setDbForTests(db: Db | undefined) {
  g.__misDb = db ? { db, kind: "pglite", close: async () => {}, ready: Promise.resolve() } : undefined
}

export { schema }
