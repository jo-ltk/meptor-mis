import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import { AUDIT_PAGE_SIZE, loadAuditPageData, loadImportHistoryData } from "@/lib/page-data"
import * as schema from "@/db/schema"
import { ensureTestOrganisation, ensureTestUserWithOrg, TEST_ORG_ID } from "./helpers/tenant-fixture"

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
    expect(result.rows.length).toBeLessThanOrEqual(AUDIT_PAGE_SIZE)
    transaction.mockRestore()
  })

  it("audit page is bounded, organisation-scoped and caps huge details in SQL", async () => {
    const otherOrg = "00000000-0000-0000-0000-000000000099"
    await ensureTestOrganisation(db, [], { id: otherOrg, name: "Other Org", slug: "other-org-audit" })
    const base = Date.now()
    await db.insert(schema.auditLogs).values([
      ...Array.from({ length: AUDIT_PAGE_SIZE + 5 }, (_, i) => ({
        organisationId: TEST_ORG_ID,
        userId: "qa-admin",
        action: "test.bounded",
        entity: "lead",
        entityId: null,
        // Incompressible-ish: a repeated character would TOAST-compress under the cap.
        details: i === 0 ? { blob: Array.from({ length: 6000 }, (_, n) => ((n * 2654435761) % 100000).toString(36)).join("-") } : { i },
        createdAt: new Date(base + i * 1000),
      })),
      {
        organisationId: otherOrg,
        userId: "qa-admin",
        action: "test.other_org",
        entity: "lead",
        entityId: null,
        details: { secret: true },
        createdAt: new Date(base + 999_000),
      },
    ])
    const result = await loadAuditPageData("qa-admin", null)
    expect(result.rows).toHaveLength(AUDIT_PAGE_SIZE)
    expect(result.nextCursor).toBeTruthy()
    expect(result.rows.every((r) => r.organisationId === TEST_ORG_ID)).toBe(true)
    expect(result.rows.some((r) => r.action === "test.other_org")).toBe(false)
    // The huge-details row is on a later page; walk to it and check it was capped, not transferred whole.
    let cursor: string | null = result.nextCursor
    let capped: unknown = result.rows.find((r) => JSON.stringify(r.details).includes("not shown here"))?.details
    for (let page = 0; page < 5 && cursor; page++) {
      const next = await loadAuditPageData("qa-admin", cursor)
      capped ??= next.rows.find((r) => JSON.stringify(r.details).includes("not shown here"))?.details
      cursor = next.nextCursor
    }
    expect(capped).toBeTruthy()
    expect(JSON.stringify(capped).length).toBeLessThan(500)
  })
})
