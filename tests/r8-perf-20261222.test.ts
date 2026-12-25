/** Final round, bug 8: how many statements a read or an import may send, and that every wait ends in a retry. In-memory PGlite only. */
import fs from "node:fs"
import path from "node:path"
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { apiRequest } from "@/lib/api-client"
import { withTransientDbRetry } from "@/lib/db-retry"
import { searchRecords } from "@/lib/global-search"
import { suggestMapping } from "@/lib/imports/fields"
import { commitBatch, stageImport } from "@/lib/imports/service"
import { READ_TIMEOUT_MS } from "@/lib/request-timeout"
import { sha256 } from "@/lib/storage"
import { ensureTestUserWithOrg, TEST_ORG_ID } from "./helpers/tenant-fixture"

const read = (f: string) => fs.readFileSync(path.join(process.cwd(), f), "utf8")

describe("statement counts", () => {
  let client: PGlite, db: Db
  let statements = 0
  beforeAll(async () => {
    client = new PGlite()
    db = drizzle({ client, schema: s, logger: { logQuery: () => void statements++ } }) as unknown as Db
    setDbForTests(db)
    await runMigrations(db, "pglite")
    await ensureDefaults(db)
    await ensureTestUserWithOrg(db, { id: "perf", name: "Perf", email: "perf@example.com", role: "manager" })
  }, 120_000)
  afterAll(async () => {
    setDbForTests(undefined)
    await client.close()
  })
  const counted = async <T>(fn: () => Promise<T>) => {
    const before = statements
    const value = await fn()
    return { value, n: statements - before }
  }
  const H = ["external_id", "enquiry_date", "candidate_name", "phone", "source", "current_stage"]
  const rows = (n: number, stage: string) =>
    Array.from({ length: n }, (_, i) => [`P${i}`, "01/11/2026", `Person ${i}`, `98${47100000 + i}`, "Google", stage])
  async function importRows(data: string[][], date: string) {
    const buffer = new TextEncoder().encode([H, ...data].map((r) => r.join(",")).join("\n"))
    const staged = await counted(() =>
      stageImport(db, {
        organisationId: TEST_ORG_ID, dataType: "candidate", filename: "p.csv", storageKey: "k", buffer, fileHash: sha256(buffer),
        sheetName: "CSV", columnMap: suggestMapping("candidate", H), dateFormat: "DMY", defaultCurrency: null, reportingDate: date, userId: "perf",
      }),
    )
    const saved = await counted(() => commitBatch(db, { batchId: staged.value.batchId, userId: "perf" }))
    return { staged, saved }
  }

  it("an import does not send statements per row, for new and for changed records", async () => {
    const first = await importRows(rows(300, "Contacted"), "2026-11-05")
    expect(first.saved.value).toMatchObject({ inserted: 300, complete: true })
    const second = await importRows(rows(300, "Interview"), "2026-11-12")
    expect(second.saved.value).toMatchObject({ updated: 300, complete: true })
    // Was about seven per row: 2,100 for each of these.
    for (const run of [first, second]) {
      expect(run.staged.n).toBeLessThanOrEqual(20)
      expect(run.saved.n).toBeLessThanOrEqual(75)
    }
    const events = await db.select().from(s.leadStageEvents)
    expect(events.filter((e) => e.eventSource === "baseline")).toHaveLength(300)
    expect(events.filter((e) => e.eventSource === "observed" && e.observedFrom === "2026-11-05")).toHaveLength(300)
  }, 60_000)

  it("the record search asks once for all lead types, five of each", async () => {
    const scope = { organisationId: TEST_ORG_ID, leadTypes: ["candidate", "employer", "hr_service"] as const, bd: false as const }
    const { value, n } = await counted(() => searchRecords(db, { ...scope, leadTypes: [...scope.leadTypes] }, "person"))
    expect(n).toBe(1)
    expect(value).toHaveLength(5)
    expect(value.every((r) => r.kind === "candidate")).toBe(true)
  })
})

describe("no wait without an end", () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it("nested retries share one time limit", async () => {
    vi.useFakeTimers()
    let runs = 0
    const run = async () => {
      runs++
      await new Promise((r) => setTimeout(r, 4_000))
      throw Object.assign(new Error("lost"), { code: "CONNECT_TIMEOUT" })
    }
    const started = Date.now()
    const result = withTransientDbRetry(() => withTransientDbRetry(run)).then(() => null, () => Date.now() - started)
    await vi.advanceTimersByTimeAsync(120_000)
    expect(await result).toBeLessThan(10_000)
    expect(runs).toBe(2)
  })

  it("a read that is never answered ends below 10 seconds", async () => {
    vi.useFakeTimers()
    vi.stubGlobal("fetch", (_: string, init: RequestInit) =>
      new Promise((_resolve, reject) => init.signal!.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")))),
    )
    const answer = apiRequest("/x")
    await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS)
    expect(await answer).toMatchObject({ ok: false, error: expect.stringContaining("did not answer in time") })
    expect(READ_TIMEOUT_MS).toBeLessThan(10_000)
  })

  it("a failed page is asked for again, not only drawn again", () => {
    for (const f of ["src/app/(app)/dashboard/error.tsx", "src/app/global-error.tsx"]) {
      expect(read(f)).toContain("onClick={() => retry()}")
      expect(read(f)).not.toMatch(/reset\(\)\}/)
    }
  })

  it("every dashboard page has a placeholder that the retry notice recognises", () => {
    const files = (fs.readdirSync("src/app/(app)/dashboard", { recursive: true }) as string[]).filter((f) => /(^|[\\/])page\.tsx$/.test(f))
    expect(files.length).toBeGreaterThan(40)
    const bare = files.filter((f) => {
      const src = read(path.join("src/app/(app)/dashboard", f))
      return src.includes("<Suspense") && !/PageSkeleton|BrandedLoader|PAGE_LOADING|<Skeleton/.test(src)
    })
    // Its page comes with the layout; the only boundary is an optional Google block.
    expect(bare.map((f) => f.replace(/\\/g, "/"))).toEqual(["account/security/page.tsx"])
  })

  it("the Excel library is not loaded with every action", () => {
    expect(read("src/lib/imports/parse.ts")).not.toMatch(/^import ExcelJS/m)
  })
})
