/**
 * Production boot check: the runtime database role must not be able to bypass Row-Level Security.
 *
 * Tenant isolation relies on RLS. If DATABASE_URL ever points at the table owner, `postgres`, or any
 * BYPASSRLS/superuser role (one wrong env var), every organisation could see every other
 * organisation's data and nothing would look broken. So in production on real PostgreSQL the app
 * refuses to serve until the role is the restricted runtime role (meptor_app).
 *
 * Local PGlite (superuser by design), development, tests and the production *build* phase are exempt.
 * Emergency escape hatch: MIS_ALLOW_UNSAFE_DB_ROLE=1 downgrades the refusal to a loud warning —
 * for a deliberate, temporary recovery only; remove it as soon as the role is fixed.
 */
import { sql } from "drizzle-orm"
import type { Db } from "./index"

export type RuntimeRoleFacts = {
  currentUser: string
  bypassRls: boolean
  superuser: boolean
  ownedPublicTables: number
}

/** Pure decision, unit-tested: returns the refusal message, or null when the role is safe to serve with. */
export function runtimeRoleProblem(facts: RuntimeRoleFacts, env: Record<string, string | undefined> = process.env): string | null {
  const reasons: string[] = []
  if (facts.superuser) reasons.push("it is a superuser")
  if (facts.bypassRls) reasons.push("it has BYPASSRLS")
  if (facts.ownedPublicTables > 0)
    reasons.push(`it owns ${facts.ownedPublicTables} public table(s), and table owners bypass RLS unless FORCE is set`)
  if (reasons.length === 0) return null
  const message =
    `Refusing to start: DATABASE_URL connects as "${facts.currentUser}" and ${reasons.join(" and ")}. ` +
    "Row-Level Security would not protect organisation data. Point DATABASE_URL at the restricted runtime role " +
    "(meptor_app). Emergency override: MIS_ALLOW_UNSAFE_DB_ROLE=1 (temporary recovery only)."
  return env.MIS_ALLOW_UNSAFE_DB_ROLE === "1" ? null : message
}

/**
 * Connection-level failures that say nothing about the role (pooler client cap during a deploy rollover, reset or timed-out
 * sockets, the server starting up). A failed boot check poisons the whole instance (every request then fails while loading the
 * instrumentation hook), so these are retried briefly before giving up. Role findings are never retried.
 */
export function isTransientConnectionError(error: unknown): boolean {
  const seen = new Set<unknown>()
  let e: unknown = error
  while (e && typeof e === "object" && !seen.has(e)) {
    seen.add(e)
    const { code, message } = e as { code?: unknown; message?: unknown }
    const text = typeof message === "string" ? message : ""
    if (/EMAXCONN|max clients reached|too many (clients|connections)|remaining connection slots/i.test(text)) return true
    if (typeof code === "string" && ["53300", "57P03", "08000", "08001", "08003", "08006", "ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "EPIPE", "CONNECT_TIMEOUT", "CONNECTION_CLOSED", "CONNECTION_ENDED"].includes(code)) return true
    e = (e as { cause?: unknown }).cause
  }
  return false
}

export async function withTransientRetry<T>(run: () => Promise<T>, delaysMs: number[] = [300, 1000, 2500]): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await run()
    } catch (error) {
      if (attempt >= delaysMs.length || !isTransientConnectionError(error)) throw error
      console.warn(`[db] runtime role check: transient connection error, retrying in ${delaysMs[attempt]}ms`)
      await new Promise((resolve) => setTimeout(resolve, delaysMs[attempt]))
    }
  }
}

/** True when the boot check applies: production runtime on real PostgreSQL (never PGlite, dev, tests or build). */
export function runtimeRoleCheckApplies(env: Record<string, string | undefined> = process.env): boolean {
  if (env.NODE_ENV !== "production") return false
  if (env.NEXT_PHASE === "phase-production-build") return false
  const url = env.DATABASE_URL ?? ""
  return url.startsWith("postgres://") || url.startsWith("postgresql://")
}

export async function assertRuntimeDbRole(db: Db, env: Record<string, string | undefined> = process.env): Promise<void> {
  if (!runtimeRoleCheckApplies(env)) return
  const res = await withTransientRetry(() => db.execute(sql`
    select current_user as "currentUser",
           coalesce((select rolbypassrls from pg_roles where rolname = current_user), false) as "bypassRls",
           coalesce((select rolsuper from pg_roles where rolname = current_user), false) as "superuser",
           (select count(*)::int from pg_tables where schemaname = 'public' and tableowner = current_user) as "ownedPublicTables"
  `))
  const rows = Array.isArray(res) ? (res as unknown as RuntimeRoleFacts[]) : ((res as unknown as { rows?: RuntimeRoleFacts[] }).rows ?? [])
  const facts = rows[0]
  if (!facts) throw new Error("Refusing to start: could not verify the runtime database role.")
  const problem = runtimeRoleProblem(
    {
      currentUser: String(facts.currentUser),
      bypassRls: facts.bypassRls === true,
      superuser: facts.superuser === true,
      ownedPublicTables: Number(facts.ownedPublicTables) || 0,
    },
    env,
  )
  if (problem) throw new Error(problem)
  if (env.MIS_ALLOW_UNSAFE_DB_ROLE === "1" && (facts.bypassRls || facts.superuser || Number(facts.ownedPublicTables) > 0)) {
    console.warn(
      `[db] WARNING: MIS_ALLOW_UNSAFE_DB_ROLE=1 is set and DATABASE_URL role "${String(facts.currentUser)}" can bypass Row-Level Security. Fix the role and remove the override.`,
    )
  }
}
