import { describe, expect, it } from "vitest"
import { poolMax, postgresPoolOptions, runtimeDatabaseUrl } from "@/db"
import { auditProductionEnv } from "@/lib/release/production-env"

describe("database pool sizing for the session pooler", () => {
  it("defaults to one app and one auth connection; caps Vercel to 1 per pool to bound backend sockets", () => {
    expect(poolMax("app", {})).toBe(1)
    expect(poolMax("auth", {})).toBe(1)
    expect(poolMax("app", { DATABASE_POOL_MAX: "2" })).toBe(2)
    expect(poolMax("auth", { AUTH_DATABASE_POOL_MAX: "1", DATABASE_POOL_MAX: "9" })).toBe(1)
    expect(poolMax("auth", { DATABASE_POOL_MAX: "9" })).toBe(1)
    // On Vercel serverless, cap at 1 regardless of requested value (A-02: prevent pool exhaustion).
    expect(poolMax("app", { VERCEL: "1", DATABASE_POOL_MAX: "9" })).toBe(1)
    expect(poolMax("app", { VERCEL: "1", DATABASE_POOL_MAX: "3" })).toBe(1)
    expect(poolMax("app", { VERCEL: "1" })).toBe(1)
    for (const bad of ["0", "-1", "abc", "1000"]) expect(poolMax("app", { DATABASE_POOL_MAX: bad })).toBe(1)
  })

  it("models total backend sockets per warm Vercel instance as app+auth (not a global Supavisor cap)", () => {
    // Each Postgres.js client has its own pool. Two configured DB roles => two pools per process.
    const app = poolMax("app", { VERCEL: "1", DATABASE_POOL_MAX: "1" })
    const auth = poolMax("auth", { VERCEL: "1", AUTH_DATABASE_POOL_MAX: "1" })
    const perInstance = app + auth
    expect(perInstance).toBe(2)

    // Aggregate backend sockets across warm instances (not counting other clients/services).
    const instances = 10
    const totalBackendSockets = perInstance * instances
    expect(totalBackendSockets).toBe(20)

    // Supavisor session mode: pool_size is per user+db+mode. With separate app/auth roles on same DB+mode,
    // app and auth each have their own pool_size ceiling (default 15 on Nano/Small/Medium per Supabase docs).
    // That means 20 app sockets would exceed a 15-per-role pool_size, but 20 is NOT "below 15 global".
    const supavisorPoolSizePerRole = 15
    expect(totalBackendSockets).toBeGreaterThan(supavisorPoolSizePerRole) // demonstrates why "60 below 15" style math is wrong
    expect(app).toBeLessThanOrEqual(supavisorPoolSizePerRole)
  })

  it("env audit warns when combined per-instance pools are large and explains Supavisor limits", () => {
    const findings = auditProductionEnv({ DATABASE_POOL_MAX: "8", AUTH_DATABASE_POOL_MAX: "6" })
    expect(findings.some((f) => f.name === "AUTH_DATABASE_POOL_MAX")).toBe(true)
    const poolWarn = findings.find((f) => f.name === "DATABASE_POOL_MAX" && f.message.includes("per user+db+mode"))
    expect(poolWarn).toBeTruthy()
    // Must not claim a single global 15-client cap for all pools.
    expect(findings.some((f) => f.message.includes("7 instances fit"))).toBe(false)
  })
})

describe("session idle timeout (deploy rollover slot release)", () => {
  it("is 45s on Vercel and off elsewhere", async () => {
    const { sessionIdleTimeout } = await import("@/db/rls")
    expect(sessionIdleTimeout({ VERCEL: "1" })).toBe("45s")
    expect(sessionIdleTimeout({})).toBe("0")
  })
})

describe("postgres pool timeouts (outage hardening)", () => {
  it("on Vercel: idle 3s, lifetime 45s, connect 5s, bounded statements/locks", () => {
    const opts = postgresPoolOptions("app", { VERCEL: "1", DATABASE_POOL_MAX: "9" })
    expect(opts.max).toBe(1)
    expect(opts.idle_timeout).toBe(3)
    expect(opts.max_lifetime).toBe(45)
    expect(opts.connect_timeout).toBe(5)
    expect(opts.connection).toMatchObject({ statement_timeout: 25_000, lock_timeout: 10_000, idle_in_transaction_session_timeout: 30_000 })
    expect(postgresPoolOptions("auth", { VERCEL: "1" }).connection.application_name).toBe("meptor-auth")
  })

  it("off Vercel keeps the longer local idle/lifetime", () => {
    const opts = postgresPoolOptions("app", {})
    expect(opts.idle_timeout).toBe(60)
    expect(opts.max_lifetime).toBe(120)
    expect(opts.connect_timeout).toBe(5)
  })
})

describe("pooler-mode detection from the connection URL", () => {
  const session = "postgresql://meptor_app.ref:pw@aws-1-ap-southeast-2.pooler.supabase.com:5432/postgres"
  const transaction = "postgresql://meptor_app.ref:pw@aws-1-ap-southeast-2.pooler.supabase.com:6543/postgres"
  const direct = "postgresql://meptor_app:pw@db.ref.supabase.co:5432/postgres"

  it("classifies transaction / session / direct by port and host", async () => {
    const { poolerMode } = await import("@/db")
    expect(poolerMode(transaction)).toBe("transaction")
    expect(poolerMode(session)).toBe("session")
    expect(poolerMode(direct)).toBe("direct")
    expect(poolerMode("postgresql://u:p@localhost:5432/mis")).toBe("direct")
    expect(poolerMode("pglite:./.data/pglite")).toBe("direct")
    expect(poolerMode(undefined)).toBe("direct")
    expect(poolerMode("not a url")).toBe("direct")
  })

  it("transaction mode: max 1 on Vercel, prepare forced off, pipeline bounded to 1", () => {
    const env = { VERCEL: "1", DATABASE_URL: transaction, DATABASE_PREPARE: "true" }
    expect(poolMax("app", env)).toBe(1)
    expect(poolMax("app", { ...env, DATABASE_POOL_MAX: "9" })).toBe(1)
    expect(poolMax("app", { DATABASE_URL: transaction, DATABASE_POOL_MAX: "9" })).toBe(2)
    const opts = postgresPoolOptions("app", env)
    expect(opts.max).toBe(1)
    expect(opts.prepare).toBe(false)
    expect(opts.max_pipeline).toBe(1)
    expect(postgresPoolOptions("app", { VERCEL: "1", DATABASE_URL: session }).max_pipeline).toBe(1)
  })

  it("session mode: max 1 on Vercel, at most 2 elsewhere, prepare stays opt-in", () => {
    expect(poolMax("app", { VERCEL: "1", DATABASE_URL: session, DATABASE_POOL_MAX: "9" })).toBe(1)
    expect(poolMax("app", { DATABASE_URL: session, DATABASE_POOL_MAX: "9" })).toBe(2)
    expect(postgresPoolOptions("app", { DATABASE_URL: session, DATABASE_PREPARE: "true" }).prepare).toBe(true)
    expect(postgresPoolOptions("app", { DATABASE_URL: session }).prepare).toBe(false)
  })

  it("each pool detects the mode from its own URL", () => {
    const env = { VERCEL: "1", DATABASE_URL: session, AUTH_DATABASE_URL: transaction }
    expect(poolMax("app", env)).toBe(1)
    expect(poolMax("auth", env)).toBe(1)
    expect(postgresPoolOptions("auth", { ...env, DATABASE_PREPARE: "true" }).prepare).toBe(false)
  })

  it("statement timeout override is bounded to 1s-60s", () => {
    expect(postgresPoolOptions("app", {}).connection.statement_timeout).toBe(25_000)
    expect(postgresPoolOptions("app", { DATABASE_STATEMENT_TIMEOUT_MS: "10000" }).connection.statement_timeout).toBe(10_000)
    for (const bad of ["0", "999", "60001", "abc"])
      expect(postgresPoolOptions("app", { DATABASE_STATEMENT_TIMEOUT_MS: bad }).connection.statement_timeout).toBe(25_000)
  })
})

describe("runtime pooler port transform",()=>{
 it("rewrites only Supabase pooler 5432 on Vercel",()=>{
  expect(runtimeDatabaseUrl("postgresql://u:p@aws.pooler.supabase.com:5432/postgres?sslmode=require",{VERCEL:"1"})).toContain(":6543/postgres?sslmode=require")
  expect(runtimeDatabaseUrl("postgresql://u:p@db.ref.supabase.co:5432/postgres",{VERCEL:"1"})).toContain(":5432")
  expect(runtimeDatabaseUrl("postgresql://u:p@aws.pooler.supabase.com:5432/postgres",{})).toContain(":5432")
  expect(runtimeDatabaseUrl("not url",{VERCEL:"1"})).toBe("not url")
 })
})
