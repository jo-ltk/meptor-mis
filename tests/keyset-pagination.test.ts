import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { sql } from "drizzle-orm"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import {
  finishKeysetPage,
  keysetPredicate,
  parseDirCursor,
  queryDescending,
  encodeDirCursor,
  type KeysetPage,
  type PageDirection,
} from "@/lib/pagination"

/** Walks a real table (many equal sort keys) through the same predicate/order/finish helpers the BD pages use. */
type Row = { id: string; d: string }
let client: PGlite
let db: ReturnType<typeof drizzle>
const col = (n: string) => sql.raw(n)

async function page(cursor: string | null, size = 4): Promise<KeysetPage<Row>> {
  const { dir, cursor: cur } = parseDirCursor(cursor)
  const where = keysetPredicate(col("d"), col("id"), cur, dir as PageDirection, true, "date")
  const desc_ = queryDescending(true, dir)
  const rows = (
    await db.execute(
      sql`select id::text as id, d::text as d from t ${where ? sql`where ${where}` : sql``} order by d ${sql.raw(desc_ ? "desc" : "asc")}, id ${sql.raw(desc_ ? "desc" : "asc")} limit ${size + 1}`,
    )
  ).rows as Row[]
  return finishKeysetPage(
    rows,
    size,
    dir,
    !!cur,
    (r) => r.d,
    (r) => r.id,
  )
}
async function walk(): Promise<string[]> {
  const out: string[] = []
  let p = await page(null)
  for (;;) {
    out.push(...p.rows.map((r) => r.id))
    if (!p.nextCursor) return out
    p = await page(p.nextCursor)
  }
}

describe("bidirectional keyset pagination (real SQL, many equal sort keys)", () => {
  beforeAll(async () => {
    client = new PGlite()
    db = drizzle(client)
    await client.exec("create table t (id uuid primary key, d date not null)")
    // 12 rows over 3 dates: every date is shared by 4 rows, so (date) alone cannot be a stable sort.
    for (let i = 0; i < 12; i++) await client.query("insert into t values (gen_random_uuid(), $1)", [`2026-01-0${(i % 3) + 1}`])
  })
  afterAll(async () => client.close())

  it("visits every row exactly once, in display order", async () => {
    const ids = await walk()
    expect(ids).toHaveLength(12)
    expect(new Set(ids).size).toBe(12)
    const all = (await client.query<Row>("select id::text as id from t order by d desc, id desc")).rows.map((r) => r.id)
    expect(ids).toEqual(all)
  })

  it("Previous returns exactly the page we came from", async () => {
    const p1 = await page(null)
    const p2 = await page(p1.nextCursor)
    const back = await page(p2.prevCursor)
    expect(back.rows).toEqual(p1.rows)
    expect(back.hasPrev).toBe(false)
    expect(back.nextCursor).not.toBeNull()
  })

  it("rows inserted at the top while on page 2 do not shift or repeat page 3 (offset paging would)", async () => {
    const p1 = await page(null)
    const p2 = await page(p1.nextCursor)
    await client.query("insert into t values (gen_random_uuid(), '2026-02-01'), (gen_random_uuid(), '2026-02-01')")
    const p3 = await page(p2.nextCursor)
    const seen = new Set([...p1.rows, ...p2.rows].map((r) => r.id))
    expect(p3.rows.every((r) => !seen.has(r.id))).toBe(true)
    expect(p3.rows).toHaveLength(4)
    await client.query("delete from t where d = '2026-02-01'")
  })

  it("deleting the row a cursor points at does not lose or repeat neighbours", async () => {
    const p1 = await page(null)
    await client.query("delete from t where id = $1", [p1.rows[p1.rows.length - 1].id])
    const p2 = await page(p1.nextCursor)
    expect(p2.rows.some((r) => p1.rows.some((x) => x.id === r.id))).toBe(false)
    const remaining = (await client.query<Row>("select id::text as id from t")).rows.length
    expect(remaining).toBe(11)
    expect((await walk()).length).toBe(11)
  })

  it("an invalid or tampered cursor falls back to the first page; direction prefix survives encoding", async () => {
    const first = await page(null)
    expect((await page("garbage")).rows).toEqual(first.rows)
    expect((await page("n.@@@")).rows).toEqual(first.rows)
    const id = first.rows[0].id
    for (const bad of [{ k: "2026-01-01", id: "x" }, { k: "a", id }, { k: "2026-02-31", id }])
      expect((await page(encodeDirCursor("next", bad))).rows).toEqual(first.rows)
    expect(parseDirCursor(encodeDirCursor("prev", { k: "a", id: "b" })).dir).toBe("prev")
  })
})
