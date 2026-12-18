import { describe, expect, it } from "vitest"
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
