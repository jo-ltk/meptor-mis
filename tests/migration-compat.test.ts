import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { compareApplied, featureMigrationStatus, readJournal } from "@/lib/release/migration-compat"

function fixture(entries: { tag: string; when: number }[], sql: Record<string, string> = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "mig-"))
  mkdirSync(path.join(dir, "meta"))
  writeFileSync(
    path.join(dir, "meta", "_journal.json"),
    JSON.stringify({ entries: entries.map((e, idx) => ({ idx, version: "7", breakpoints: true, ...e })) }),
  )
  for (const e of entries) writeFileSync(path.join(dir, `${e.tag}.sql`), sql[e.tag] ?? `select '${e.tag}';`)
  return dir
}

describe("migration compatibility gate", () => {
  it("accepts the repository's real journal", () => {
    const { entries, errors } = readJournal(path.resolve(__dirname, "../drizzle"))
    expect(errors).toEqual([])
    expect(entries.length).toBeGreaterThanOrEqual(35)
  })

  it("flags non-increasing when, missing files, and pgcrypto after 0013", () => {
    const dir = fixture(
      [
        { tag: "0000_a", when: 10 },
        { tag: "0001_b", when: 5 },
      ],
      { "0001_b": "select 1;" },
    )
    try {
      expect(readJournal(dir).errors.join("\n")).toMatch(/strictly increasing/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
    const tags = Array.from({ length: 15 }, (_, i) => ({ tag: `${String(i).padStart(4, "0")}_m`, when: i + 1 }))
    const dir2 = fixture(tags, { "0014_m": "select hmac('a','b','sha256'); -- digest(ignored)" })
    try {
      expect(readJournal(dir2).errors.join("\n")).toMatch(/0014_m calls pgcrypto/)
    } finally {
      rmSync(dir2, { recursive: true, force: true })
    }
  })

  it("journal 0052-0055 applied, 0056 absent: vacancies+team ready, only BD archive pending", () => {
    const { entries } = readJournal(path.resolve(__dirname, "../drizzle"))
    const appliedThrough0055 = entries.filter((e) => e.idx <= 55).map((e) => ({ hash: e.hash, created_at: e.when }))
    expect(entries.filter((e) => e.idx >= 52 && e.idx <= 55)).toHaveLength(4)
    expect(featureMigrationStatus(entries, appliedThrough0055)).toEqual({
      vacancies: "ready",
      team: "ready",
      bdArchive: "pending",
    })
    const appliedThrough0051 = entries.filter((e) => e.idx <= 51).map((e) => ({ hash: e.hash, created_at: e.when }))
    expect(featureMigrationStatus(entries, appliedThrough0051)).toEqual({
      vacancies: "pending",
      team: "pending",
      bdArchive: "pending",
    })
  })

  it("reports migrations missing from the database (the 0018 incident)", () => {
    const dir = fixture([
      { tag: "0000_a", when: 1 },
      { tag: "0001_b", when: 2 },
    ])
    try {
      const { entries } = readJournal(dir)
      const behind = compareApplied(entries, [{ hash: entries[0].hash, created_at: 1 }])
      expect(behind.ok).toBe(false)
      expect(behind.missing).toEqual(["0001_b"])
      const current = compareApplied(
        entries,
        entries.map((e) => ({ hash: e.hash, created_at: e.when })),
      )
      expect(current.ok).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("matches a database migrated from LF files against a CRLF checkout (and vice versa)", () => {
    const sqlText = "select 1;\nselect 2;\n"
    const dir = fixture([{ tag: "0000_a", when: 1 }], { "0000_a": sqlText.replace(/\n/g, "\r\n") })
    const dirLf = fixture([{ tag: "0000_a", when: 1 }], { "0000_a": sqlText })
    try {
      const crlf = readJournal(dir).entries
      const lf = readJournal(dirLf).entries
      expect(crlf[0].hash).not.toBe(lf[0].hash)
      expect(compareApplied(crlf, [{ hash: lf[0].hash, created_at: 1 }]).ok).toBe(true)
      expect(compareApplied(lf, [{ hash: crlf[0].hash, created_at: 1 }]).ok).toBe(true)
      expect(compareApplied(lf, [{ hash: "deadbeef", created_at: 1 }]).ok).toBe(false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
      rmSync(dirLf, { recursive: true, force: true })
    }
  })

  it("flags a missing migration that drizzle would skip because a newer one is already applied", () => {
    const dir = fixture([
      { tag: "0000_a", when: 1 },
      { tag: "0001_b", when: 2 },
      { tag: "0002_c", when: 3 },
    ])
    try {
      const { entries } = readJournal(dir)
      const r = compareApplied(entries, [
        { hash: entries[0].hash, created_at: 1 },
        { hash: entries[2].hash, created_at: 3 },
      ])
      expect(r.missing).toEqual(["0001_b"])
      expect(r.skippedByDrizzle).toEqual(["0001_b"])
      expect(r.ok).toBe(false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("fails when a required column is absent even if hashes match", () => {
    const r = compareApplied(
      [],
      [],
      [
        { table: "organisations", column: null },
        { table: "organisation_members", column: null },
        { table: "session", column: "id" },
      ],
    )
    expect(r.ok).toBe(false)
    expect(r.schemaProblems).toContainEqual(expect.stringContaining("session.active_organisation_id"))
    // production catalog as observed on 2026-12-06: no organisation tables at all
    const prodLike = compareApplied(
      [],
      [],
      [
        { table: "session", column: "id" },
        { table: "leads", column: null },
      ],
    )
    expect(prodLike.ok).toBe(false)
    expect(prodLike.schemaProblems.length).toBeGreaterThanOrEqual(3)
  })
})
