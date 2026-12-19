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

type Holder = { db: Db; kind: "pglite" | "postgres"; close: () => Promise<void>; ready: Promise<void> }

const g = globalThis as unknown as { __misDb?: Holder; __misAuthDb?: Holder; __misWebhookDb?: Holder }
const scopedTransaction = new AsyncLocalStorage<Tx>()

/** Run all getDb() calls in the callback on the already-authenticated transaction. */
export function withScopedTransaction<T>(tx: Tx, fn: () => Promise<T>): Promise<T> {
  return scopedTransaction.run(tx, fn)
}

export function databaseUrl(): string {
  return process.env.DATABASE_URL || "pglite:./.data/pglite"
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

/** Pool size per serverless instance. Session-pooler connections are pinned per client socket, so keep these small. */
export function poolMax(kind: "app" | "auth" | "webhook", env: Record<string, string | undefined> = process.env) {
  const raw = kind === "auth" ? env.AUTH_DATABASE_POOL_MAX : kind === "webhook" ? env.WEBHOOK_DATABASE_POOL_MAX : env.DATABASE_POOL_MAX
  // Supavisor's session pool is shared across all Vercel instances. Keep each
  // process to one socket per role; project-level instance limits still matter.
  const fallback = 1
  const n = Math.floor(Number(raw))
  const requested = Number.isFinite(n) && n >= 1 && n <= 20 ? n : fallback
  // Default stays 1. On Vercel serverless, cap at 1 to bound backend sockets: (app+auth+webhook)*warm instances + other clients.
  // Supavisor session mode: pool_size is per user+db+mode (separate app/auth/webhook roles => separate pools when URLs differ),
  // max client connections is a separate pooler limit, and backend connections also count toward Postgres max_connections.
  // Transaction mode (port 6543) is NOT supported by this Postgres.js/Drizzle runtime (pipelining). See docs/audits.
  return env.VERCEL === "1" ? 1 : Math.min(requested, 3)
}

/**
 * Opt-in SQL trace for performance work (MIS_QUERY_LOG=1): one "[sql]" line per statement, so the queries a page runs can be
 * counted. Off by default; statement text only, never parameter values.
 */
const queryLogger =
  process.env.MIS_QUERY_LOG === "1"
    ? { logQuery: (query: string) => console.log(`[sql] ${query.replace(/\s+/g, " ").slice(0, 160)}`) }
    : undefined

function createHolder(url: string, kind: "app" | "auth" | "webhook" = "app"): Holder {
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
  const sql = postgres(url, {
    max: poolMax(kind),
    // Supabase transaction pooler (port 6543) does not support prepared statements.
    prepare: process.env.DATABASE_PREPARE === "true",
    // Serverless (Vercel): a function is frozen between requests, so pooled sockets silently die behind the Supabase
    // pooler and the next query on one waits until the platform timeout. Keep idle_timeout short but long enough
    // to reuse sockets across back-to-back requests within a warm instance.
    // Short on Vercel so a warm-but-idle instance hands its session-pooler slot back quickly (deploy rollovers overlap old
    // and new instances against the 15-slot pool); see also sessionIdleTimeout in src/db/rls.ts.
    idle_timeout: process.env.VERCEL === "1" ? 10 : 60,
    max_lifetime: process.env.VERCEL === "1" ? 60 : 120,
    connect_timeout: 15,
  })
  const db = drizzle({ client: sql, schema, logger: queryLogger }) as unknown as Db
  return { db, kind: "postgres", close: () => sql.end(), ready: Promise.resolve() }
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
  const url = process.env.AUTH_DATABASE_URL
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
  const url = process.env.WEBHOOK_DATABASE_URL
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
