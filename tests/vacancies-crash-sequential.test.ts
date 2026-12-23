import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

// Production: one socket, max_pipeline 1 (src/db/index.ts). Parallel queries on a
// reserved transaction connection pipeline past the Supavisor limit and crashed
// Vacancies intermittently on direct load (error ref 767687336) even after the
// join-alias fix. Recruitment reads on one DbOrTx must stay sequential.
describe("vacancies crash regression", () => {
  it("recruitment service never fans out Promise.all on one transaction", () => {
    const src = readFileSync("src/lib/recruitment/service.ts", "utf8")
    const code = src.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n")
    expect(code).not.toContain("Promise.all")
  })
  it("vacancies page gates run sequentially", () => {
    const src = readFileSync("src/app/(app)/dashboard/vacancies/page.tsx", "utf8")
    expect(src).not.toContain("Promise.all([requirePage")
  })
})
