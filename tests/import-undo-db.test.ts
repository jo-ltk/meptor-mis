/** Undo import against real migrations on in-memory PGlite: preview + undo a committed batch. */
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { eq } from "drizzle-orm"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { undoImportBatch, undoImportPreview } from "@/lib/imports/service"
import { ensureTestUserWithOrg, TEST_ORG_ID } from "./helpers/tenant-fixture"

let client: PGlite
let db: Db
let batchId: string

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await ensureTestUserWithOrg(db, { id: "undo_admin", role: "admin" })
  const [stage] = await db.select().from(s.stageDefinitions).limit(1)
  const committedAt = new Date()
  const [batch] = await db
    .insert(s.importBatches)
    .values({
      organisationId: TEST_ORG_ID,
      dataType: "candidate",
      status: "committed",
      originalFilename: "dummy.xlsx",
      fileHash: "undo-test-hash",
      fileSize: 100,
      storageKey: "undo-test",
      columnMap: {},
      reportingDate: "2026-12-23",
      uploadedBy: "undo_admin",
      committedBy: "undo_admin",
      committedAt,
      totalRows: 2,
      newRows: 2,
    })
    .returning({ id: s.importBatches.id })
  batchId = batch.id
  await db.insert(s.leads).values(
    [1, 2].map((n) => ({
      organisationId: TEST_ORG_ID,
      leadType: "candidate",
      name: `Undo Dummy ${n}`,
      phone: `984700000${n}`,
      enquiryDate: "2026-12-23",
      stageId: stage.id,
      createdBatchId: batchId,
      createdAt: committedAt,
      updatedAt: committedAt,
    })),
  )
})
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})

describe("undo import (db)", () => {
  it("preview counts created leads", async () => {
    // Like runAction: preview runs on the open org transaction, not a fresh connection.
    const preview = await db.transaction((tx) =>
      undoImportPreview(tx as unknown as Db, { batchId, orgId: TEST_ORG_ID }),
    )
    expect(preview).toMatchObject({ filename: "dummy.xlsx", archived: 2, kept: 0 })
  })


  it("undo archives created leads and marks batch undone", async () => {
    const result = await db.transaction((tx) =>
      undoImportBatch(tx as unknown as Db, {
      batchId,
      orgId: TEST_ORG_ID,
      userId: "undo_admin",
        userEmail: "undo_admin@test.local",
      }),
    )
    expect(result).toEqual({ archived: 2, kept: 0 })
    const leads = await db.select().from(s.leads).where(eq(s.leads.createdBatchId, batchId))
    expect(leads.every((l) => l.archivedAt)).toBe(true)
    const [batch] = await db.select().from(s.importBatches).where(eq(s.importBatches.id, batchId))
    expect(batch.status).toBe("undone")
  })
})
