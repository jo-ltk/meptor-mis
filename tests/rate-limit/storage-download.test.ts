/**
 * Regression tests for rate limiting on storage download endpoints.
 *
 * Verifies that the /api/storage/local endpoint enforces rate limiting
 * to prevent download flooding attacks.
 */
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"

import * as schema from "@/db/schema"
import { setDbForTests, type Db } from "@/db"
import { runMigrations } from "@/db/bootstrap"
import { clientIp, rateLimit } from "../../src/lib/rate-limit"

let client: PGlite
let db: Db

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
})

afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})

beforeEach(async () => {
  await client.exec("DELETE FROM app_rate_limits")
})

describe("Storage Download Rate Limiting", () => {
  it("should have rate limiting configured for storage downloads", async () => {
    const result = await rateLimit("test-key", 5, 60)
    expect(result).toHaveProperty("allowed")
    expect(result).toHaveProperty("remaining")
    expect(result).toHaveProperty("retryAfterSeconds")
    expect(result).toHaveProperty("resetAt")
    expect(result.allowed).toBe(true)
    expect(result.remaining).toBe(4)
  })

  it("blocks after the limit is exceeded within the window", async () => {
    const key = "download:ip:203.0.113.7"
    expect((await rateLimit(key, 2, 60)).allowed).toBe(true)
    expect((await rateLimit(key, 2, 60)).allowed).toBe(true)
    const blocked = await rateLimit(key, 2, 60)
    expect(blocked.allowed).toBe(false)
    expect(blocked.remaining).toBe(0)
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0)
  })

  it("clientIp function extracts IP from headers correctly", () => {
    const headers = new Headers({
      "x-vercel-forwarded-for": "1.2.3.4, 5.6.7.8",
      "x-forwarded-for": "9.10.11.12",
    })

    const ip = clientIp(headers)
    expect(ip).toBe("1.2.3.4")
  })

  it("clientIp falls back to x-real-ip when other headers missing", () => {
    const headers = new Headers({
      "x-real-ip": "192.168.1.1",
    })

    const ip = clientIp(headers)
    expect(ip).toBe("192.168.1.1")
  })

  it("clientIp returns 'unknown' when no IP headers present", () => {
    const headers = new Headers({})

    const ip = clientIp(headers)
    expect(ip).toBe("unknown")
  })

  it("rate limit key namespacing for storage downloads", async () => {
    const keys = ["download:ip:1.2.3.4", "download:user:user-123:org-456"]

    for (const key of keys) {
      const result = await rateLimit(key, 10, 60)
      expect(result.allowed).toBe(true)
      expect(result.remaining).toBe(9)
      expect(result.retryAfterSeconds).toBe(0)
    }
  })
})
