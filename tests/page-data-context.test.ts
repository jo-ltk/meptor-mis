import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import { loadAuditPageData, loadImportHistoryData } from "@/lib/page-data"
import * as schema from "@/db/schema"
import { ensureTestUserWithOrg } from "./helpers/tenant-fixture"

let client: PGlite
let db: Db

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await ensureTestUserWithOrg(db, { id: "qa-admin", role: "admin" })
})

afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})

describe("administrative page database context", () => {
  it("loads import settings, count and page rows in one verified transaction", async () => {
    const transaction = vi.spyOn(db, "transaction")
    const result = await loadImportHistoryData("qa-admin", null)
    expect(transaction).toHaveBeenCalledTimes(1)
    expect(result.settings.timeZone).toBeTruthy()
    expect(result.total).toBe(0)
    expect(result.rows).toEqual([])
    transaction.mockRestore()
  })

  it("loads audit settings and capped rows sequentially in one verified transaction", async () => {
    const transaction = vi.spyOn(db, "transaction")
    const result = await loadAuditPageData("qa-admin", null)
    expect(transaction).toHaveBeenCalledTimes(1)
    expect(result.settings.timeZone).toBeTruthy()
    expect(result.rows.length).toBeLessThanOrEqual(200)
    transaction.mockRestore()
  })
})
