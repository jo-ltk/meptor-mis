import { describe, expect, it } from "vitest"
import { poolMax, postgresPoolOptions } from "@/db"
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
  it("on Vercel: idle 5s, lifetime 60s, connect 8s, bounded statements/locks", () => {
    const opts = postgresPoolOptions("app", { VERCEL: "1", DATABASE_POOL_MAX: "9" })
    expect(opts.max).toBe(1)
    expect(opts.idle_timeout).toBe(5)
    expect(opts.max_lifetime).toBe(60)
    expect(opts.connect_timeout).toBe(8)
    expect(opts.connection).toMatchObject({ statement_timeout: 25_000, lock_timeout: 10_000, idle_in_transaction_session_timeout: 30_000 })
    expect(postgresPoolOptions("auth", { VERCEL: "1" }).connection.application_name).toBe("meptor-auth")
  })

  it("off Vercel keeps the longer local idle/lifetime", () => {
    const opts = postgresPoolOptions("app", {})
    expect(opts.idle_timeout).toBe(60)
    expect(opts.max_lifetime).toBe(120)
    expect(opts.connect_timeout).toBe(8)
  })
})
