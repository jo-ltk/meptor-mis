import fs from "node:fs"
import path from "node:path"
import { describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

import { safeErrorFacts } from "@/lib/api"

/** A Drizzle-style wrapper around a Postgres server error. */
function wrapped(cause: Record<string, unknown>) {
  return Object.assign(new Error("Failed query: update leads set name = $1\nparams: Jane Secret"), { cause })
}

describe("safeErrorFacts never logs row values", () => {
  it("keeps the Postgres code, object names and server message", () => {
    const facts = safeErrorFacts(wrapped({ code: "42703", message: 'column "x" does not exist', table: "leads" }))
    expect(facts).toEqual({ code: "42703", table: "leads", message: 'column "x" does not exist' })
  })

  it("drops the message of data exceptions, which quote the rejected input", () => {
    const facts = safeErrorFacts(
      wrapped({ code: "22P02", message: 'invalid input syntax for type integer: "Jane Secret"', column: "positions" }),
    )
    expect(facts).toEqual({ code: "22P02", column: "positions" })
    expect(JSON.stringify(facts)).not.toContain("Jane")
  })

  it("never logs Drizzle's wrapper message with query parameters", () => {
    const facts = safeErrorFacts(new Error("Failed query: select 1\nparams: Jane Secret"))
    expect(JSON.stringify(facts)).not.toContain("Jane")
  })

  it("keeps a plain application error message", () => {
    expect(safeErrorFacts(new Error("Route used headers() during prerender"))).toEqual({ message: "Route used headers() during prerender" })
  })

  it("copes with non-errors", () => {
    expect(safeErrorFacts(null)).toEqual({})
    expect(safeErrorFacts("boom")).toEqual({})
  })
})

describe("server logs", () => {
  it("never print a caught error as it is: a database error carries the query and the values typed in", () => {
    const files = fs.readdirSync("src", { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f))
    const raw = files.flatMap((f) => {
      const text = fs.readFileSync(path.join("src", f), "utf8")
      if (text.startsWith("\"use client\"") || f.replaceAll("\\", "/").startsWith("lib/motion/")) return []
      const lines = text.match(/console\.(error|warn)\([^\n]*, ?((e|err|error)|(e|err|error) instanceof Error \? (e|err|error)\.message : \S+)\)$/gm)
      return (lines ?? []).map((line) => `${f}: ${line}`)
    })
    expect(files.length).toBeGreaterThan(300)
    expect(raw).toEqual([])
  })
})
