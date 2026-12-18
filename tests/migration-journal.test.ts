import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"

// The same check as tests/pg/migrations.suite.ts, without PostgreSQL: a SQL file that is not in the journal is never applied
// (this is how 0047_reporting_query_indexes.sql went unused until it was renumbered to 0050).
const dir = path.join(process.cwd(), "drizzle")
const journal = JSON.parse(readFileSync(path.join(dir, "meta", "_journal.json"), "utf8")) as {
  entries: { idx: number; tag: string; when: number }[]
}

describe("migration journal", () => {
  it("lists every SQL file exactly once, and nothing else", () => {
    const files = readdirSync(dir)
      .filter((f) => f.endsWith(".sql"))
      .map((f) => f.replace(/\.sql$/, ""))
      .sort()
    expect(journal.entries.map((e) => e.tag).sort()).toEqual(files)
  })

  it("has consecutive indexes, unique migration numbers and increasing timestamps", () => {
    expect(journal.entries.map((e) => e.idx)).toEqual(journal.entries.map((_, i) => i))
    const numbers = journal.entries.map((e) => e.tag.slice(0, 4))
    expect(new Set(numbers).size).toBe(numbers.length)
    for (let i = 1; i < journal.entries.length; i++) expect(journal.entries[i].when).toBeGreaterThan(journal.entries[i - 1].when)
  })
})
