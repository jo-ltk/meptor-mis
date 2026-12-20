import { describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

import { resolveIdentityKey } from "@/db/rls"

const REAL = "a".repeat(64)
const PG = "postgresql://meptor_app:x@db.example.com:5432/postgres"

describe("resolveIdentityKey", () => {
  it("uses a configured key everywhere", () => {
    expect(resolveIdentityKey({ DATABASE_IDENTITY_HMAC_KEY: REAL, DATABASE_URL: PG, NODE_ENV: "production" })).toBe(REAL)
    expect(resolveIdentityKey({ DATABASE_IDENTITY_HMAC_KEY: REAL, DATABASE_URL: "pglite:./.data/pglite", NODE_ENV: "development" })).toBe(
      REAL,
    )
  })

  it("falls back to the throw-away key only for local PGlite outside production", () => {
    expect(resolveIdentityKey({ DATABASE_URL: "pglite:./.data/pglite", NODE_ENV: "development" })).toMatch(/^[0-9a-f]{64}$/)
    expect(resolveIdentityKey({ NODE_ENV: "development" })).toMatch(/^[0-9a-f]{64}$/)
  })

  it("fails closed on real PostgreSQL without a key", () => {
    expect(() => resolveIdentityKey({ DATABASE_URL: PG, NODE_ENV: "development" })).toThrow(/DATABASE_IDENTITY_HMAC_KEY/)
  })

  it("fails closed in production mode even on PGlite", () => {
    expect(() => resolveIdentityKey({ DATABASE_URL: "pglite:./.data/pglite", NODE_ENV: "production" })).toThrow(
      /DATABASE_IDENTITY_HMAC_KEY/,
    )
  })

  it("rejects a malformed configured key instead of silently replacing it", () => {
    expect(() => resolveIdentityKey({ DATABASE_IDENTITY_HMAC_KEY: "short", DATABASE_URL: "pglite:x", NODE_ENV: "development" })).toThrow()
  })
})

import { readFileSync } from "node:fs"
describe("identity auto-repair + change password", () => {
  it("0061 definer provision function granted only to meptor_app", () => {
    const sql = readFileSync("drizzle/0061_identity_key_autoprovision.sql", "utf8")
    expect(sql).toContain("SECURITY DEFINER")
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.app_provision_identity_key(text,text) TO meptor_app")
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.app_provision_identity_key(text,text) FROM PUBLIC")
  })
  it("health/session auto-repair and account security has change-password form", () => {
    expect(readFileSync("src/app/api/health/ready/route.ts", "utf8")).toContain("ensureIdentityKeyProvisioned")
    expect(readFileSync("src/lib/session.ts", "utf8")).toContain("ensureIdentityKeyProvisioned")
    const ui = readFileSync("src/app/(app)/dashboard/account/security/security-client.tsx", "utf8")
    expect(ui).toContain("authClient.changePassword")
    expect(ui).toContain("Current password")
  })
})
