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
import { serverEnv } from "@/config/server"
import { onVercel } from "@/lib/hosting"
import * as schema from "./schema"

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0]
export type DbOrTx = Db | Tx
/**
 * Work done as several short transactions, one after the other. The app has one connection per server instance, so long work (an import)
 * must give it back between steps. A Db is one; organisationSteps() in lib/organisation-context.ts is one for a signed-in user.
 */
export type Transactions = { transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> }

type Holder = {
  db: Db
  kind: "pglite" | "postgres"
  close: () => Promise<void>
  /** Stop using this client: work on it may finish, but once it shows no progress for `graceSeconds` its socket is closed. */
  discard?: (graceSeconds?: number) => void
  ready: Promise<void>
  /** Wall-clock time of the last sign of life inside a transaction: now, while one may still be waiting for a slow statement. */
  movedAt?: () => number
  /** Wall-clock time of the last statement sent, and how long an unused socket may be trusted. */
  lastUsed: number
  staleAfterMs: number
}

type OutsideRequest = <T>(fn: () => T) => T
const g = globalThis as unknown as {
  __misDb?: Holder
  __misAuthDb?: Holder
  __misWebhookDb?: Holder
  __misOutside?: OutsideRequest
  __misScopedTransaction?: AsyncLocalStorage<Tx>
  __misTransactionOwner?: AsyncLocalStorage<Holder>
}
/**
 * The wall clock, for deciding whether a socket is still good. Read outside the render: Next.js counts a Date.now() inside one as page
 * content that changes, and gives up prerendering that page's shell. This module is first loaded when the server starts
 * (instrumentation.ts), before any request, and that context is kept for every bundle. performance.now() is no substitute: it may stand
 * still while the instance is suspended, and that gap is the thing to be measured.
 */
g.__misOutside ??= AsyncLocalStorage.snapshot() as OutsideRequest
const wallClock = () => g.__misOutside!(() => Date.now())
/**
 * The open transaction, shared by every bundle like the connection itself. getAuth() is shared too and may come from another bundle: with
 * a store of its own that code did not see the caller's transaction and waited for ever for the one connection the caller was holding.
 */
const scopedTransaction = (g.__misScopedTransaction ??= new AsyncLocalStorage<Tx>())
/** The client whose open transaction the running code belongs to: a statement sent from there proves the one before it was answered. */
const transactionOwner = (g.__misTransactionOwner ??= new AsyncLocalStorage<Holder>())

/** Run all getDb() calls in the callback on the already-authenticated transaction. */
export function withScopedTransaction<T>(tx: Tx, fn: () => Promise<T>): Promise<T> {
  return scopedTransaction.run(tx, fn)
}

export function runtimeDatabaseUrl(url: string | undefined, env: Record<string, string | undefined> = serverEnv): string | undefined {
  if (!url || !onVercel(env) || env.DATABASE_POOLER_PORT_TRANSFORM === "off") return url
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
  return runtimeDatabaseUrl(serverEnv.DATABASE_URL) || "pglite:./.data/pglite"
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
export function databaseUrlFor(kind: "app" | "auth" | "webhook", env: Record<string, string | undefined> = serverEnv) {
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
export function poolMax(kind: "app" | "auth" | "webhook", env: Record<string, string | undefined> = serverEnv) {
  const raw = kind === "auth" ? env.AUTH_DATABASE_POOL_MAX : kind === "webhook" ? env.WEBHOOK_DATABASE_POOL_MAX : env.DATABASE_POOL_MAX
  const mode = poolerMode(databaseUrlFor(kind, env))
  const fallback = 1
  const n = Math.floor(Number(raw))
  const requested = Number.isFinite(n) && n >= 1 && n <= 20 ? n : fallback
  if (mode === "transaction") return Math.min(requested, onVercel(env) ? 1 : 2)
  if (onVercel(env)) return 1
  return Math.min(requested, mode === "session" ? 2 : 3)
}

/** Statement timeout (ms): DATABASE_STATEMENT_TIMEOUT_MS overrides within 1s–60s; default 25s as before. */
export function statementTimeoutMs(env: Record<string, string | undefined> = serverEnv) {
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
export function postgresPoolOptions(kind: "app" | "auth" | "webhook", env: Record<string, string | undefined> = serverEnv) {
  const vercel = onVercel(env)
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
const traceQuery =
  serverEnv.MIS_QUERY_LOG === "1" ? (query: string) => console.log(`[sql] ${query.replace(/\s+/g, " ").slice(0, 160)}`) : undefined
const queryLogger = traceQuery ? { logQuery: traceQuery } : undefined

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
    return { db, kind: "pglite", close: () => client.close(), ready: client.waitReady, lastUsed: 0, staleAfterMs: Infinity }
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const postgres = require("postgres") as typeof import("postgres")
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { drizzle } = require("drizzle-orm/postgres-js") as typeof import("drizzle-orm/postgres-js")
  // Detect the pooler mode from the URL actually being opened, not from whichever env var happens to be set.
  const urlKey = kind === "auth" ? "AUTH_DATABASE_URL" : kind === "webhook" ? "WEBHOOK_DATABASE_URL" : "DATABASE_URL"
  const options = postgresPoolOptions(kind, { ...serverEnv, [urlKey]: url })
  const sql = postgres(url, options)
  let openTransactions = 0
  let progressAt = 0
  const discard = (graceSeconds = 5) => {
    const quietLeft = graceSeconds * 1000 - (wallClock() - progressAt)
    // Busy is not dead: closing the socket under a running import made it fail and lose its work.
    if (openTransactions > 0 && quietLeft > 0) return void setTimeout(discard, quietLeft + 50, graceSeconds).unref?.()
    void sql.end({ timeout: openTransactions > 0 ? 0 : graceSeconds }).catch(() => {})
  }
  const h: Holder = {
    db: undefined as unknown as Db,
    kind: "postgres",
    close: () => sql.end(),
    discard,
    ready: Promise.resolve(),
    lastUsed: wallClock(),
    movedAt: () => (openTransactions > 0 && wallClock() - progressAt < SLOW_STATEMENT_MS ? wallClock() : progressAt),
    staleAfterMs: (options.idle_timeout + 1) * 1000,
  }
  h.db = drizzle({
    client: sql,
    schema,
    logger: {
      logQuery: (query: string) => {
        h.lastUsed = wallClock()
        if (transactionOwner.getStore() === h) progressAt = h.lastUsed
        traceQuery?.(query)
      },
    },
  }) as unknown as Db
  const transaction = h.db.transaction.bind(h.db) as Db["transaction"]
  h.db.transaction = ((fn, config) =>
    transaction(async (tx) => {
      openTransactions++
      progressAt = wallClock()
      try {
        const result = await transactionOwner.run(h, () => fn(tx))
        // Its last statement was answered. Work waiting behind a long report counts from here, not from when that report was asked for.
        progressAt = wallClock()
        return result
      } finally {
        openTransactions--
      }
    }, config)) as Db["transaction"]
  return h
}

type HolderKey = "__misDb" | "__misAuthDb" | "__misWebhookDb"
/** Work on a replaced client may finish; it is cut off after this long without progress. Longer than any statement may run (25 s). */
const REPLACED_GRACE_SECONDS = 30

/**
 * The client to use now. A suspended serverless instance does not run its idle timer, and its clock-based timers do not catch up when it
 * wakes: the socket it kept was closed by the pooler long ago, nothing told the driver, and the first statement written to it was never
 * answered (saves over 10 s, endless skeletons). The wall clock does show the gap, so a client unused for longer than its own idle limit
 * is replaced before use. On an instance that stayed awake its socket is already closed by then, so nothing is lost.
 */
function live(key: HolderKey, create: () => Holder): Holder {
  const h = g[key]
  if (h && wallClock() - h.lastUsed <= h.staleAfterMs) return h
  if (h && !h.discard) return h
  const next = create()
  // In use from now on: a second caller in the same moment must not replace it again.
  next.lastUsed = wallClock()
  g[key] = next
  h?.discard?.(REPLACED_GRACE_SECONDS)
  return next
}

function holder(): Holder {
  return live("__misDb", () => createHolder(databaseUrl()))
}

/** A connection that gave no answer at all. Its code makes every caller treat it like any other lost connection: retry on a new one. */
export class ConnectionStalledError extends Error {
  code = "CONNECT_TIMEOUT"
  constructor() {
    super("The database connection did not answer.")
    this.name = "ConnectionStalledError"
  }
}

/** The first answer of a connection takes milliseconds. This long without one, and without other work moving on it, means a dead socket. */
export const FIRST_ANSWER_MS = 4_000
/** An open transaction has had an answer already, so its socket lives: pages wait this long for the statement it runs. */
const SLOW_STATEMENT_MS = 15_000
/** A timer this late means that this thread was busy, or the instance was suspended. */
const LATE_MS = 100

/**
 * Waits for `answer` at most `ms`, or for as long as the page queues behind work that is getting answers on the same connection: replacing
 * that one failed pages that only had to wait their turn. A save does not queue that long (see answerLimit). Without an answer, the instance gets a new client (work running on the old one may still finish) and the
 * caller gets a retryable error. PGlite and work inside an open transaction are never cut off.
 */
export async function firstAnswer<T>(kind: "app" | "auth", start: () => Promise<T>, ms = FIRST_ANSWER_MS): Promise<T> {
  if (kind === "app" && scopedTransaction.getStore()) return start()
  // getDb()/getAuthDb() first: they replace a stale client, so the one watched here is the one that will be used.
  if (kind === "auth") getAuthDb()
  else holder()
  const key: HolderKey = kind === "auth" && g.__misAuthDb ? "__misAuthDb" : "__misDb"
  const used = g[key]
  // In an async function on purpose: a Drizzle query runs again each time it is awaited, and `work` is used more than once below.
  const work = (async () => start())()
  if (!used?.discard) return work
  let timer: ReturnType<typeof setTimeout> | undefined
  const stalled = new Promise<never>((_, reject) => {
    let due = 0
    const wait = (time: number) => {
      due = wallClock() + time
      timer = setTimeout(giveUp, time)
    }
    const giveUp = () => {
      const now = wallClock()
      const quiet = now - (used.movedAt?.() ?? 0)
      if (ms >= FIRST_ANSWER_MS && quiet < ms) return wait(ms - quiet)
      // Busy with a big report, this thread has not read what arrived meanwhile, and timers run before reading: good connections were
      // thrown away with the work on them. One more moment to read; a dead connection is still silent after it.
      if (now - due > LATE_MS) return wait(Math.min(ms, 500))
      if (g[key] === used) {
        g[key] = undefined
        used.discard?.(REPLACED_GRACE_SECONDS)
      }
      console.warn(`[db] no answer on the ${kind} connection within ${ms}ms; replaced`)
      reject(new ConnectionStalledError())
    }
    wait(ms)
  })
  work.catch(() => {})
  try {
    return await Promise.race([work, stalled])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Connection used ONLY by Better Auth (user/session/account/verification). In production set AUTH_DATABASE_URL to the
 * restricted auth role (meptor_auth); it falls back to DATABASE_URL only in local dev / PGlite; production on PostgreSQL fails closed (assertAuthDatabaseUrl).
 */
/** Pure check, unit-tested: in production on real PostgreSQL, Better Auth must use its own restricted role. */
export function assertAuthDatabaseUrl(env: Record<string, string | undefined> = serverEnv): void {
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
  const url = runtimeDatabaseUrl(serverEnv.AUTH_DATABASE_URL)
  if (!url || url === databaseUrl()) return getDb()
  if (url.startsWith("pglite:")) throw new Error("AUTH_DATABASE_URL must be a postgres:// URL.")
  return live("__misAuthDb", () => createHolder(url, "auth")).db
}

/** getAuthDb() for code that keeps the client for the life of the process (Better Auth): always forwards to the current one. */
export function currentAuthDb(): Db {
  return new Proxy(getAuthDb(), {
    get(_, prop) {
      const db = getAuthDb()
      const value = Reflect.get(db, prop, db)
      return typeof value === "function" ? value.bind(db) : value
    },
  })
}

/**
 * Connection used ONLY by the Razorpay webhook route (billing). In production set WEBHOOK_DATABASE_URL to the
 * dedicated webhook role (meptor_webhook). It falls back to DATABASE_URL for local dev / PGlite only when no
 * dedicated URL is configured, so local behavior is unchanged; production must provide WEBHOOK_DATABASE_URL.
 */
export function getWebhookDb(): Db {
  const url = runtimeDatabaseUrl(serverEnv.WEBHOOK_DATABASE_URL)
  if (!url || url === databaseUrl()) {
    // Local dev / PGlite has no role separation; production requires a dedicated webhook role.
    if (serverEnv.NODE_ENV === "production") {
      throw new Error("WEBHOOK_DATABASE_URL must be configured for the dedicated webhook role in production.")
    }
    return getDb()
  }
  if (url.startsWith("pglite:")) throw new Error("WEBHOOK_DATABASE_URL must be a postgres:// URL.")
  return live("__misWebhookDb", () => createHolder(url, "webhook")).db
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
  g.__misDb = db
    ? { db, kind: "pglite", close: async () => {}, ready: Promise.resolve(), lastUsed: 0, staleAfterMs: Infinity }
    : undefined
}

export { schema }
