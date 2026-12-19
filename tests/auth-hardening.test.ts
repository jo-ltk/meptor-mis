import { PGlite } from "@electric-sql/pglite"
import { createHmac } from "node:crypto"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

import { setDbForTests, type Db } from "@/db"
import { runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { assertSecureBaseUrl } from "@/lib/auth"

function totp(uri: string, now = Date.now()) {
  const secret = new URL(uri).searchParams.get("secret") ?? ""
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
  let bits = ""
  for (const c of secret) bits += alphabet.indexOf(c).toString(2).padStart(5, "0")
  const bytes = Buffer.from(bits.match(/.{8}/g)?.map((x) => parseInt(x, 2)) ?? [])
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 30_000)))
  const digest = createHmac("sha1", bytes).update(counter).digest()
  const offset = digest[digest.length - 1] & 15
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0")
}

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
    // Challenge is off by default (owner, 2026-12-19); this suite exercises the enrolled flow.
    vi.stubEnv("TWO_FACTOR_LOGIN_CHALLENGE", "on")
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
      }),
    )

  it("sets a Secure, HttpOnly, SameSite cookie with the __Secure- prefix on success", async () => {
    const { getAuth } = await import("@/lib/auth")
    const auth = getAuth()
    await auth.api.createUser({ body: { email: "rate@example.com", password: "A-long-test-password-1", name: "Rate", role: "viewer" } })
    const res = await signIn(auth, "A-long-test-password-1", "203.0.113.50")
    expect(res.status).toBe(200)
    const cookie = res.headers.getSetCookie().find((c) => c.includes("session_token"))!
    const prefix = process.env.AUTH_COOKIE_PREFIX || "mis"
    expect(cookie).toMatch(new RegExp(`^__Secure-${prefix}\\.session_token=`))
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

  it("locks a two-factor challenge after five invalid codes and rejects the next attempt", async () => {
    const { getAuth } = await import("@/lib/auth")
    const auth = getAuth()
    const email = "mfa-lock@example.com"
    const password = "Mfa-lock-test-password-1"
    await auth.api.createUser({ body: { email, password, name: "MFA lock test", role: "viewer" } })
    const request = (path: string, body: unknown, cookie = "") =>
      auth.handler(
        new Request(`https://mis.example.com/api/auth${path}`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: "https://mis.example.com", ...(cookie ? { cookie } : {}) },
          body: JSON.stringify(body),
        }),
      )
    const cookies = (res: Response) =>
      res.headers
        .getSetCookie()
        .map((value) => value.split(";", 1)[0])
        .join("; ")
    const firstLogin = await request("/sign-in/email", { email, password })
    expect(firstLogin.status).toBe(200)
    const sessionCookie = cookies(firstLogin)
    // Wrong password must be distinguishable from a server failure (the security
    // page maps this code to "password is incorrect"; see src/lib/mfa-error.ts).
    const wrongPassword = await request("/two-factor/enable", { password: "not-the-password-1", issuer: "Meptor test", method: "totp" }, sessionCookie)
    expect(wrongPassword.status).toBe(400)
    expect(((await wrongPassword.json()) as { code?: string }).code).toBe("INVALID_PASSWORD")
    const enabled = await request("/two-factor/enable", { password, issuer: "Meptor test", method: "totp" }, sessionCookie)
    expect(enabled.status).toBe(200)
    const { totpURI } = (await enabled.json()) as { totpURI: string }
    const setup = await request("/two-factor/verify-totp", { code: totp(totpURI), trustDevice: false }, sessionCookie)
    expect(setup.status).toBe(200)
    const afterSetup = cookies(setup) || sessionCookie
    await request("/sign-out", {}, afterSetup)
    const challenge = await request("/sign-in/email", { email, password })
    expect(challenge.status).toBe(200)
    const challengeCookie = cookies(challenge)
    const good = totp(totpURI)
    const wrong = good === "000000" ? "000001" : "000000"
    const failures: number[] = []
    for (let i = 0; i < 5; i++)
      failures.push((await request("/two-factor/verify-totp", { code: wrong, trustDevice: false }, challengeCookie)).status)
    expect(failures.every((status) => status !== 200)).toBe(true)
    expect((await request("/two-factor/verify-totp", { code: good, trustDevice: false }, challengeCookie)).status).toBe(429)
  })
})
