import { describe, expect, it, vi } from "vitest"
import { assertAuthDatabaseUrl } from "@/db"
import { runtimeRoleCheckApplies, runtimeRoleProblem } from "@/db/runtime-role"

const PG = "postgresql://meptor_app:x@db.example.com:5432/postgres"
const safe = { currentUser: "meptor_app", bypassRls: false, superuser: false, ownedPublicTables: 0 }

describe("runtime DB role boot check", () => {
  it("allows the restricted runtime role", () => {
    expect(runtimeRoleProblem(safe, {})).toBeNull()
  })

  it("refuses BYPASSRLS, superuser and table-owner roles", () => {
    expect(runtimeRoleProblem({ ...safe, currentUser: "postgres", bypassRls: true }, {})).toMatch(/BYPASSRLS/)
    expect(runtimeRoleProblem({ ...safe, superuser: true }, {})).toMatch(/superuser/)
    expect(runtimeRoleProblem({ ...safe, ownedPublicTables: 40 }, {})).toMatch(/owns 40 public table/)
  })

  it("emergency override downgrades the refusal (documented recovery only)", () => {
    expect(runtimeRoleProblem({ ...safe, bypassRls: true }, { MIS_ALLOW_UNSAFE_DB_ROLE: "1" })).toBeNull()
  })

  it("applies only in production on real PostgreSQL, never PGlite/dev/build", () => {
    expect(runtimeRoleCheckApplies({ NODE_ENV: "production", DATABASE_URL: PG })).toBe(true)
    expect(runtimeRoleCheckApplies({ NODE_ENV: "production", DATABASE_URL: "pglite:./.data/pglite" })).toBe(false)
    expect(runtimeRoleCheckApplies({ NODE_ENV: "development", DATABASE_URL: PG })).toBe(false)
    expect(runtimeRoleCheckApplies({ NODE_ENV: "test", DATABASE_URL: PG })).toBe(false)
    expect(runtimeRoleCheckApplies({ NODE_ENV: "production", DATABASE_URL: PG, NEXT_PHASE: "phase-production-build" })).toBe(false)
    expect(runtimeRoleCheckApplies({ NODE_ENV: "production" })).toBe(false)
  })
})

describe("AUTH_DATABASE_URL fail-closed", () => {
  const auth = "postgresql://meptor_auth:x@db.example.com:5432/postgres"

  it("requires a separate auth URL in production on PostgreSQL", () => {
    expect(() => assertAuthDatabaseUrl({ NODE_ENV: "production", DATABASE_URL: PG })).toThrow(/AUTH_DATABASE_URL/)
    expect(() => assertAuthDatabaseUrl({ NODE_ENV: "production", DATABASE_URL: PG, AUTH_DATABASE_URL: PG })).toThrow(/AUTH_DATABASE_URL/)
    expect(() => assertAuthDatabaseUrl({ NODE_ENV: "production", DATABASE_URL: PG, AUTH_DATABASE_URL: auth })).not.toThrow()
  })

  it("keeps local PGlite, dev, test and build working without it", () => {
    expect(() => assertAuthDatabaseUrl({ NODE_ENV: "production", DATABASE_URL: "pglite:./.data/pglite" })).not.toThrow()
    expect(() => assertAuthDatabaseUrl({ NODE_ENV: "development", DATABASE_URL: PG })).not.toThrow()
    expect(() => assertAuthDatabaseUrl({ NODE_ENV: "test", DATABASE_URL: PG })).not.toThrow()
    expect(() => assertAuthDatabaseUrl({ NODE_ENV: "production", DATABASE_URL: PG, NEXT_PHASE: "phase-production-build" })).not.toThrow()
  })
})

describe("runtime DB role check: transient connection errors", () => {
  it("classifies pooler saturation and socket failures as transient, role findings as not", async () => {
    const { isTransientConnectionError } = await import("@/db/runtime-role")
    const pooler = Object.assign(new Error("Failed query"), {
      cause: Object.assign(new Error("(EMAXCONNSESSION) max clients reached in session mode"), { code: "XX000" }),
    })
    expect(isTransientConnectionError(pooler)).toBe(true)
    expect(isTransientConnectionError(Object.assign(new Error("x"), { code: "ECONNRESET" }))).toBe(true)
    expect(isTransientConnectionError(new Error("Refusing to start: it has BYPASSRLS"))).toBe(false)
    expect(isTransientConnectionError(Object.assign(new Error("permission denied"), { code: "42501" }))).toBe(false)
  })

  it("retries transient failures, then succeeds; gives up after the last delay", async () => {
    const { withTransientRetry } = await import("@/db/runtime-role")
    const transient = Object.assign(new Error("too many clients already"), { code: "53300" })
    let calls = 0
    await expect(withTransientRetry(async () => (++calls < 3 ? Promise.reject(transient) : "ok"), [0, 0, 0])).resolves.toBe("ok")
    expect(calls).toBe(3)
    calls = 0
    await expect(
      withTransientRetry(async () => {
        calls++
        throw transient
      }, [0, 0]),
    ).rejects.toBe(transient)
    expect(calls).toBe(3)
    calls = 0
    await expect(
      withTransientRetry(async () => {
        calls++
        throw new Error("role")
      }, [0, 0]),
    ).rejects.toThrow("role")
    expect(calls).toBe(1)
  })
})

describe("bootstrap must not poison the instance on transient failures", () => {
  const transient = () => Object.assign(new Error("(EMAXCONNSESSION) max clients reached in session mode"), { code: "XX000" })
  const instantSleep = async () => {}

  it("classifies the wider transient set, never permission/role errors", async () => {
    const { isTransientConnectionError, UnsafeDbRoleError } = await import("@/db/runtime-role")
    for (const code of ["CONNECTION_DESTROYED", "57P01", "57014", "55P03", "40001", "40P01", "EAI_AGAIN"])
      expect(isTransientConnectionError(Object.assign(new Error("x"), { code })), code).toBe(true)
    expect(isTransientConnectionError(new Error("Connection terminated unexpectedly"))).toBe(true)
    expect(isTransientConnectionError(new UnsafeDbRoleError("Refusing to start"))).toBe(false)
    expect(isTransientConnectionError(Object.assign(new Error("password authentication failed"), { code: "28P01" }))).toBe(false)
  })

  it("register path resolves on transient failure and retries in the background until success", async () => {
    const { startDatabaseBootstrap } = await import("@/db/bootstrap")
    let calls = 0
    const run = vi.fn(async () => {
      calls++
      if (calls < 3) throw transient()
    })
    await expect(startDatabaseBootstrap({ run, delaysMs: [0, 0, 0], sleep: instantSleep })).resolves.toBeUndefined()
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(3))
  })

  it("still throws on a verified unsafe role and on configuration errors", async () => {
    const { startDatabaseBootstrap } = await import("@/db/bootstrap")
    const { UnsafeDbRoleError } = await import("@/db/runtime-role")
    // Real register() waits up to initialWaitMs, so a fast finding wins the race and throws. The injected
    // sleep therefore never resolves here (an instant sleep would simulate the wait expiring first).
    const neverSleep = () => new Promise<void>(() => {})
    await expect(
      startDatabaseBootstrap({
        run: async () => {
          throw new UnsafeDbRoleError("Refusing to start: BYPASSRLS")
        },
        sleep: neverSleep,
      }),
    ).rejects.toThrow(/BYPASSRLS/)
    await expect(
      startDatabaseBootstrap({
        run: async () => {
          throw new Error("AUTH_DATABASE_URL must be configured")
        },
        sleep: neverSleep,
      }),
    ).rejects.toThrow(/AUTH_DATABASE_URL/)
  })

  it("an unsafe role found by a background retry latches the refusal via onUnsafe", async () => {
    const { startDatabaseBootstrap } = await import("@/db/bootstrap")
    const { UnsafeDbRoleError } = await import("@/db/runtime-role")
    const onUnsafe = vi.fn()
    let calls = 0
    const run = vi.fn(async () => {
      calls++
      if (calls === 1) throw transient()
      throw new UnsafeDbRoleError("Refusing to start: superuser")
    })
    await expect(startDatabaseBootstrap({ run, delaysMs: [0], sleep: instantSleep, onUnsafe })).resolves.toBeUndefined()
    await vi.waitFor(() => expect(onUnsafe).toHaveBeenCalledTimes(1))
    expect(onUnsafe.mock.calls[0][0]).toBeInstanceOf(UnsafeDbRoleError)
  })
})
