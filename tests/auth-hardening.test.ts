import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

import { setDbForTests, type Db } from "@/db"
import { runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { assertSecureBaseUrl } from "@/lib/auth"

let client: PGlite
let db: Db

describe("production HTTPS requirement", () => {
  const prod = { NODE_ENV: "production" }
  it("accepts https and localhost, refuses plain http elsewhere, and needs a URL", () => {
    expect(() => assertSecureBaseUrl({ ...prod, BETTER_AUTH_URL: "https://mis.example.com" })).not.toThrow()
    expect(() => assertSecureBaseUrl({ ...prod, BETTER_AUTH_URL: "http://localhost:3000" })).not.toThrow()
    expect(() => assertSecureBaseUrl({ ...prod, BETTER_AUTH_URL: "http://mis.example.com" })).toThrow(/https/)
    expect(() => assertSecureBaseUrl({ ...prod })).toThrow(/required/)
    expect(() => assertSecureBaseUrl({ NODE_ENV: "development", BETTER_AUTH_URL: "http://mis.example.com" })).not.toThrow()
    expect(() => assertSecureBaseUrl({ ...prod, NEXT_PHASE: "phase-production-build" })).not.toThrow()
  })
})

describe("production login rate limiting (database counters) and Secure cookies", () => {
  beforeAll(async () => {
    vi.stubEnv("NODE_ENV", "production")
    vi.stubEnv("BETTER_AUTH_URL", "https://mis.example.com")
    vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-not-used-in-production-0123456789")
    client = new PGlite()
    db = drizzle({ client, schema: s }) as unknown as Db
    await runMigrations(db, "pglite")
    setDbForTests(db)
  })
  afterAll(async () => {
    setDbForTests(undefined)
    vi.unstubAllEnvs()
    await client.close()
  })

  const signIn = async (auth: { handler: (r: Request) => Promise<Response> }, password: string, ip: string) =>
    auth.handler(
      new Request("https://mis.example.com/api/auth/sign-in/email", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://mis.example.com", "x-forwarded-for": ip },
        body: JSON.stringify({ email: "rate@example.com", password }),
      })
    )

  it("sets a Secure, HttpOnly, SameSite cookie with the __Secure- prefix on success", async () => {
    const { getAuth } = await import("@/lib/auth")
    const auth = getAuth()
    await auth.api.createUser({ body: { email: "rate@example.com", password: "A-long-test-password-1", name: "Rate", role: "viewer" } })
    const res = await signIn(auth, "A-long-test-password-1", "203.0.113.50")
    expect(res.status).toBe(200)
    const cookie = res.headers.getSetCookie().find((c) => c.includes("session_token"))!
    expect(cookie).toMatch(/^__Secure-mis\.session_token=/)
    expect(cookie).toMatch(/;\s*Secure/i)
    expect(cookie).toMatch(/;\s*HttpOnly/i)
    expect(cookie).toMatch(/;\s*SameSite=Lax/i)
  })

  it("blocks repeated wrong passwords with 429 (counted in the rate_limit table) and keeps other addresses unaffected", async () => {
    const { getAuth } = await import("@/lib/auth")
    const auth = getAuth()
    const statuses: number[] = []
    for (let i = 0; i < 8; i++) statuses.push((await signIn(auth, "wrong-password-" + i, "198.51.100.7")).status)
    expect(statuses.slice(0, 5).every((x) => x === 401)).toBe(true)
    expect(statuses.slice(5).every((x) => x === 429)).toBe(true)
    const rows = await client.query<{ key: string; count: number }>(`select key, count from rate_limit where key like '198.51.100.7|%'`)
    expect(rows.rows.length).toBeGreaterThan(0)
    expect((await signIn(auth, "wrong", "198.51.100.8")).status).toBe(401)
  })
})
