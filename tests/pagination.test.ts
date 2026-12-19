import { describe, it, expect } from "vitest"
import { clampPageSize, decodeCursor, encodeCursor, pageInMemory, splitCursorPage, stableKey } from "@/lib/pagination"

describe("pagination keyset helpers", () => {
  it("encodes and decodes a cursor", () => {
    const raw = encodeCursor({ k: "2026-01-02", id: "id-9" })
    expect(decodeCursor(raw)).toEqual({ k: "2026-01-02", id: "id-9" })
  })

  it("invalid / tampered / empty cursor -> null (fail safe to first page)", () => {
    expect(decodeCursor(null)).toBeNull()
    expect(decodeCursor("")).toBeNull()
    expect(decodeCursor("not-base64!!")).toBeNull()
    expect(decodeCursor(Buffer.from(JSON.stringify({ k: 1 })).toString("base64url"))).toBeNull() // k not string
    expect(decodeCursor(Buffer.from(JSON.stringify({ k: "x" })).toString("base64url"))).toBeNull() // missing id
    expect(decodeCursor(Buffer.from(JSON.stringify({ k: "x", id: "" })).toString("base64url"))).toBeNull() // empty id
    expect(decodeCursor(Buffer.from(JSON.stringify({ k: "x", id: "y", extra: 1 })).toString("base64url"))).toEqual({ k: "x", id: "y" }) // extra ignored
  })

  it("does not produce a next cursor when no extra row", () => {
    const page = splitCursorPage([1, 2, 3], 3, String, (n) => `id${n}`)
    expect(page.rows).toEqual([1, 2, 3])
    expect(page.hasMore).toBe(false)
    expect(page.nextCursor).toBeNull()
  })

  it("produces next cursor + hasMore when one extra row is present", () => {
    const page = splitCursorPage(
      [1, 2, 3, 4],
      3,
      (n) => `k${n}`,
      (n) => `id${n}`,
    )
    expect(page.rows).toEqual([1, 2, 3])
    expect(page.hasMore).toBe(true)
    const next = decodeCursor(page.nextCursor!)
    expect(next).toEqual({ k: "k3", id: "id3" })
  })

  it("continuity: next page has no duplicates and no gaps (stable unique sort)", () => {
    // Simulate a stable keyset query ordering by (k,id) asc over 7 items, pageSize 3.
    const all = [
      { k: "a", id: "1" },
      { k: "a", id: "2" },
      { k: "a", id: "3" },
      { k: "b", id: "1" },
      { k: "b", id: "2" },
      { k: "c", id: "1" },
      { k: "c", id: "2" },
    ]
    const seen = new Set<string>()
    let cursor: string | null = null
    let pages = 0
    while (pages < 10) {
      // keyset filter for asc (k,id): (k,id) > cursor
      const cur = decodeCursor(cursor)
      const filtered = cur ? all.filter((r) => r.k > cur.k || (r.k === cur.k && r.id > cur.id)) : [...all]
      const slice = filtered.slice(0, 3 + 1)
      const page = splitCursorPage(
        slice,
        3,
        (r) => r.k,
        (r) => r.id,
      )
      for (const r of page.rows) {
        const key = `${r.k}/${r.id}`
        expect(seen.has(key)).toBe(false) // no duplicate across pages
        seen.add(key)
      }
      if (!page.hasMore) break
      cursor = page.nextCursor
      pages++
    }
    expect(seen.size).toBe(all.length) // no missing
  })

  it("clampPageSize", () => {
    expect(clampPageSize(0, 50, 100)).toBe(1)
    expect(clampPageSize(99999, 50, 100)).toBe(100)
    expect(clampPageSize(NaN, 50, 100)).toBe(50)
    expect(clampPageSize("25", 50, 100)).toBe(25)
    expect(clampPageSize(undefined, 50, 100)).toBe(50)
  })

  it("stableKey", () => {
    expect(stableKey(new Date("2026-01-01T00:00:00.000Z"))).toBe("2026-01-01T00:00:00.000Z")
    expect(stableKey("x")).toBe("x")
    expect(stableKey(5)).toBe("5")
    expect(stableKey(null)).toBe("")
    expect(stableKey(undefined)).toBe("")
  })
})

describe("pageInMemory (recruitment record lists)", () => {
  type R = { id: string; d: string }
  // Many equal dates so only the id tiebreaker keeps pages stable.
  const rows: R[] = Array.from({ length: 23 }, (_, i) => ({
    id: `id-${String(i).padStart(3, "0")}`,
    d: `2026-01-${String(1 + (i % 3)).padStart(2, "0")}`,
  }))
  const get = (cursor: string | null) =>
    pageInMemory(
      rows,
      cursor,
      5,
      (r) => r.d,
      (r) => r.id,
    )
  it("walks every row exactly once with Next, newest first", () => {
    const seen: string[] = []
    let cursor: string | null = null
    for (let guard = 0; guard < 10; guard++) {
      const p = get(cursor)
      seen.push(...p.rows.map((r) => r.id))
      if (!p.nextCursor) break
      cursor = p.nextCursor
    }
    expect(seen).toHaveLength(23)
    expect(new Set(seen).size).toBe(23)
    expect(p0().rows[0].d >= p0().rows[4].d).toBe(true)
  })
  const p0 = () => get(null)
  it("reports each page's position so the pager can say 'Showing 6–10 of 23'", () => {
    const first = get(null)
    const second = get(first.nextCursor)
    expect(first.offset).toBe(0)
    expect(second.offset).toBe(5)
    expect(get(second.prevCursor).offset).toBe(0)
    expect(first.total).toBe(23)
  })
  it("Previous returns exactly the page you came from", () => {
    const first = get(null)
    const second = get(first.nextCursor)
    expect(second.hasPrev).toBe(true)
    expect(get(second.prevCursor).rows.map((r) => r.id)).toEqual(first.rows.map((r) => r.id))
    expect(first.hasPrev).toBe(false)
  })
  it("last page has no Next, total is the full count, tampered cursor falls back to page one", () => {
    let p = get(null)
    while (p.nextCursor) p = get(p.nextCursor)
    expect(p.hasNext).toBe(false)
    expect(p.rows).toHaveLength(3)
    expect(p.total).toBe(23)
    expect(get("n.garbage").rows.map((r) => r.id)).toEqual(get(null).rows.map((r) => r.id))
  })
})
