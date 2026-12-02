import { describe, expect, it } from "vitest"
import { poolMax } from "@/db"
import { auditProductionEnv } from "@/lib/release/production-env"

describe("database pool sizing for the session pooler", () => {
  it("defaults to one app and one auth connection and caps Vercel instances", () => {
    expect(poolMax("app", {})).toBe(1)
    expect(poolMax("auth", {})).toBe(1)
    expect(poolMax("app", { DATABASE_POOL_MAX: "2" })).toBe(2)
    expect(poolMax("auth", { AUTH_DATABASE_POOL_MAX: "1", DATABASE_POOL_MAX: "9" })).toBe(1)
    expect(poolMax("auth", { DATABASE_POOL_MAX: "9" })).toBe(1)
    expect(poolMax("app", { VERCEL: "1", DATABASE_POOL_MAX: "9" })).toBe(3)
    expect(poolMax("app", { VERCEL: "1", DATABASE_POOL_MAX: "5" })).toBe(3)
    expect(poolMax("app", { VERCEL: "1" })).toBe(1)
    for (const bad of ["0", "-1", "abc", "1000"]) expect(poolMax("app", { DATABASE_POOL_MAX: bad })).toBe(1)
  })
  it("env audit warns when the combined per-instance pools are large", () => {
    const findings = auditProductionEnv({ DATABASE_POOL_MAX: "8", AUTH_DATABASE_POOL_MAX: "6" })
    expect(findings.some((f) => f.name === "AUTH_DATABASE_POOL_MAX")).toBe(true)
  })
})
