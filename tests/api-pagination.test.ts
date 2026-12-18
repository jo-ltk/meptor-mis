/**
 * Server-side paging of the platform lists: validated page size, stable newest-first keyset order (created_at, id)
 * with microsecond-exact cursors, and a 400-class error for a manipulated cursor. Real migrations on in-memory PGlite.
 */
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { encodeCursor } from "@/lib/pagination"
import { InvalidCursorError, listPlatformOrganisationsPage, platformKeyset, PLATFORM_PAGE_MAX } from "@/lib/platform-admin"

let client: PGlite
let db: Db

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  // 7 organisations; three share one created_at instant so the id tie-breaker is exercised.
  const same = new Date("2026-12-01T10:00:00.123Z")
  await db.insert(s.organisations).values(
    Array.from({ length: 7 }, (_, i) => ({
      id: `00000000-0000-4000-8000-0000000001${String(i).padStart(2, "0")}`,
      name: `Paged ${i}`,
      slug: `paged-${i}`,
      status: "active",
      createdAt: i < 3 ? same : new Date(Date.UTC(2026, 10, 1 + i)),
    })),
  )
})
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})

describe("platform keyset validation", () => {
  it("clamps the page size to 1..100 and defaults to 50", () => {
    expect(platformKeyset({}).pageSize).toBe(50)
    expect(platformKeyset({ limit: "5" }).pageSize).toBe(5)
    expect(platformKeyset({ limit: "0" }).pageSize).toBe(1)
    expect(platformKeyset({ limit: "999999" }).pageSize).toBe(PLATFORM_PAGE_MAX)
    expect(platformKeyset({ limit: "abc" }).pageSize).toBe(50)
  })

  it("rejects tampered, foreign or injected cursors", () => {
    for (const c of [
      "garbage",
      encodeCursor({ k: "2026-12-01 10:00:00+00", id: "not-a-uuid" }),
      encodeCursor({ k: "'; drop table x; --", id: "00000000-0000-4000-8000-000000000001" }),
    ])
      expect(() => platformKeyset({ cursor: c }), c).toThrow(InvalidCursorError)
    expect(
      platformKeyset({ cursor: encodeCursor({ k: "2026-12-01 10:00:00.123456+05:30", id: "00000000-0000-4000-8000-000000000001" }) }).after,
    ).toBeTruthy()
  })
})

describe("platform organisations are paged newest first", () => {
  it("returns every organisation exactly once across pages, including created_at ties", async () => {
    const all = (await listPlatformOrganisationsPage("admin", { limit: 100 })).rows.map((o) => o.id)
    const seen: string[] = []
    let cursor: string | null = null
    let pages = 0
    do {
      const page = await listPlatformOrganisationsPage("admin", { limit: 2, cursor })
      expect(page.rows.length).toBeLessThanOrEqual(2)
      seen.push(...page.rows.map((o) => o.id))
      cursor = page.nextCursor
      pages++
    } while (cursor && pages < 50)
    expect(seen).toEqual(all)
    expect(new Set(seen).size).toBe(seen.length)
    expect(seen.filter((id) => id.includes("-0000000001")).length).toBe(7)
    const dates = (await listPlatformOrganisationsPage("admin", { limit: 100 })).rows.map((o) => o.createdAt.getTime())
    expect([...dates].sort((a, b) => b - a)).toEqual(dates)
  })
})
