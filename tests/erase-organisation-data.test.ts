/** "Delete all data" (drizzle/0069) on in-memory PGlite: one organisation is emptied, the other is untouched. */
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { eq } from "drizzle-orm"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { eraseOrganisationData } from "@/lib/erase-data"
import { ensureTestUserWithOrg, TEST_ORG_ID } from "./helpers/tenant-fixture"

const OTHER = "00000000-0000-0000-0000-000000000002"
let client: PGlite
let db: Db

beforeAll(async () => {
  client = new PGlite()
  db = drizzle(client, { schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db)
  await ensureDefaults(db)
  await ensureTestUserWithOrg(db, { id: "boss" })
  await ensureTestUserWithOrg(db, { id: "staff", role: "employee" })
  await db.insert(s.organisations).values({ id: OTHER, name: "Other", slug: "other", status: "active" })
  await ensureTestUserWithOrg(db, { id: "outsider" }, OTHER)
  for (const organisationId of [TEST_ORG_ID, OTHER]) {
    const [company] = await db.insert(s.bdCompanies).values({ organisationId, name: "Acme", nameKey: "acme" } as typeof s.bdCompanies.$inferInsert).returning()
    expect(company).toBeTruthy()
    await db.insert(s.auditLogs).values({ organisationId, action: "seed" })
  }
}, 120_000)

afterAll(async () => {
  await client.close()
})

describe("delete all data", () => {
  it("refuses someone who is not an owner or administrator there", async () => {
    await expect(db.transaction((tx) => eraseOrganisationData(tx, TEST_ORG_ID, "staff"))).rejects.toThrow()
    await expect(db.transaction((tx) => eraseOrganisationData(tx, TEST_ORG_ID, "outsider"))).rejects.toThrow()
    expect(await db.select().from(s.bdCompanies)).toHaveLength(2)
  })

  it("empties this organisation, removes its other staff and keeps the rest", async () => {
    const done = await db.transaction((tx) => eraseOrganisationData(tx, TEST_ORG_ID, "boss"))
    expect(done).toMatchObject({ records: 1, users: 1, files: [] })
    expect((await db.select().from(s.bdCompanies)).map((c) => c.organisationId)).toEqual([OTHER])
    expect((await db.select().from(s.user)).map((u) => u.id).sort()).toEqual(["boss", "outsider"])
    const mine = await db.select().from(s.auditLogs).where(eq(s.auditLogs.organisationId, TEST_ORG_ID))
    expect(mine.map((a) => a.action)).toEqual(["organisation.erase_data"])
    expect((await db.select().from(s.stageDefinitions)).length).toBeGreaterThan(0)
  })
})
