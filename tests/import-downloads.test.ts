/**
 * Raw import data downloads (rejected rows and the original file) are least-privilege: imports:manage only, never just
 * reports:view, and never another organisation's batch. Real migrations on in-memory PGlite; the session is mocked.
 */
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { eq } from "drizzle-orm"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const { who, auditLog } = vi.hoisted(() => ({
  who: { userId: null as string | null, orgId: null as string | null },
  auditLog: [] as Array<Record<string, unknown>>,
}))

vi.mock("server-only", () => ({}))
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: () => unknown) => fn }))
vi.mock("next/headers", () => ({ headers: async () => new Headers() }))
vi.mock("@/lib/audit", () => ({ audit: async (e: Record<string, unknown>) => void auditLog.push(e) }))
vi.mock("@/db/bootstrap", async (orig) => ({ ...(await orig<typeof import("@/db/bootstrap")>()), ensureDatabase: async () => {} }))
vi.mock("@/lib/storage", async (orig) => ({
  ...(await orig<typeof import("@/lib/storage")>()),
  getStorage: () => ({
    exists: async () => true,
    createSignedDownload: async (key: string) => `/api/storage/local?k=${encodeURIComponent(key)}`,
  }),
}))
vi.mock("@/lib/auth", () => ({
  getAuth: () => ({
    api: {
      getSession: async () => {
        if (!who.userId) return null
        const { getDb } = await import("@/db")
        const { user } = await import("@/db/schema")
        const [u] = await getDb().select().from(user).where(eq(user.id, who.userId))
        return { user: { ...u, banned: u.banned ?? false }, session: { id: "sess", activeOrganisationId: who.orgId, impersonatedBy: null } }
      },
    },
  }),
}))
vi.mock("@/db/rls", async () => {
  const { getDb: db } = await import("@/db")
  return {
    getCurrentOrgId: () => who.orgId,
    hasVerifiedContext: () => false,
    getUserDb: () => db(),
    requireCurrentOrgId: () => who.orgId,
    withUserContext: async (_u: string, _o: string, fn: (tx: unknown) => Promise<unknown>) => fn(db()),
  }
})

import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { GET as rejectedRows } from "@/app/api/imports/[id]/rejected/route"
import { GET as originalFile } from "@/app/api/imports/[id]/file/route"

const ORG_A = "00000000-0000-0000-0000-0000000000a1"
const ORG_B = "00000000-0000-0000-0000-0000000000b1"
const BATCH_A = "00000000-0000-4000-8000-0000000000a1"
const BATCH_B = "00000000-0000-4000-8000-0000000000b1"
const U = { admin: "dl-admin", mgr: "dl-mgr", emp: "dl-emp", view: "dl-view", bAdmin: "dl-b-admin" }

let client: PGlite
let db: Db
const as = (userId: string | null, orgId: string | null = null) => {
  who.userId = userId
  who.orgId = orgId
}
const ctx = (id: string) => ({ params: Promise.resolve({ id }) })
const req = (id: string, kind: "rejected" | "file") => new Request(`http://localhost/api/imports/${id}/${kind}`)
const rejected = (id: string) => rejectedRows(req(id, "rejected"), ctx(id))
const file = (id: string) => originalFile(req(id, "file"), ctx(id))

async function member(userId: string, orgId: string, role: string) {
  await db
    .insert(s.user)
    .values({ id: userId, name: userId, email: `${userId}@example.com`, emailVerified: true, role: "admin" })
    .onConflictDoNothing()
  await db.insert(s.organisationMembers).values({ organisationId: orgId, userId, role, isDefault: true })
}
async function batch(id: string, orgId: string, userId: string) {
  await db.insert(s.importBatches).values({
    id,
    organisationId: orgId,
    dataType: "candidate",
    originalFilename: "people.xlsx",
    fileHash: id,
    fileSize: 10,
    storageKey: `imports/${id}.xlsx`,
    columnMap: {},
    reportingDate: "2026-11-30",
    uploadedBy: userId,
    status: "committed",
    rejectedRows: 1,
  })
  const [row] = await db
    .insert(s.importRows)
    .values({
      organisationId: orgId,
      batchId: id,
      rowNumber: 2,
      raw: { Name: "Private Person", Phone: "+91 98470 43210" },
      normalized: {},
      status: "invalid",
    })
    .returning({ id: s.importRows.id })
  await db
    .insert(s.importRowIssues)
    .values({ organisationId: orgId, batchId: id, rowId: row.id, severity: "error", code: "missing", message: "Enquiry date is missing" })
}

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await db.insert(s.organisations).values([
    { id: ORG_A, name: "A", slug: "dl-a", status: "active" },
    { id: ORG_B, name: "B", slug: "dl-b", status: "active" },
  ])
  await member(U.admin, ORG_A, "admin")
  await member(U.mgr, ORG_A, "manager")
  await member(U.emp, ORG_A, "employee")
  await member(U.view, ORG_A, "viewer")
  await member(U.bAdmin, ORG_B, "admin")
  await batch(BATCH_A, ORG_A, U.admin)
  await batch(BATCH_B, ORG_B, U.bAdmin)
})
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})
beforeEach(() => {
  auditLog.length = 0
  as(null)
})

describe("rejected-row and original-file downloads need imports:manage", () => {
  it.each([
    ["administrator", U.admin],
    ["MIS manager", U.mgr],
  ])("an %s downloads the rejected rows (audited) and the original file", async (_n, uid) => {
    as(uid, ORG_A)
    const res = await rejected(BATCH_A)
    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toContain("spreadsheetml")
    expect(auditLog.some((e) => e.action === "import.download_rejected_rows" && e.entityId === BATCH_A && e.organisationId === ORG_A)).toBe(
      true,
    )
    expect((await file(BATCH_A)).status).toBe(307)
  })

  it.each([
    ["employee", U.emp],
    ["viewer (has reports:view)", U.view],
  ])("an %s is refused both downloads (403)", async (_n, uid) => {
    as(uid, ORG_A)
    expect((await rejected(BATCH_A)).status).toBe(403)
    expect((await file(BATCH_A)).status).toBe(403)
    expect(auditLog).toHaveLength(0)
  })

  it("a signed-out visitor gets 401", async () => {
    expect((await rejected(BATCH_A)).status).toBe(401)
    expect((await file(BATCH_A)).status).toBe(401)
  })

  it("another organisation's batch is not found, even for an administrator", async () => {
    as(U.bAdmin, ORG_B)
    expect((await rejected(BATCH_A)).status).toBe(404)
    expect((await file(BATCH_A)).status).toBe(404)
    expect((await rejected(BATCH_B)).status).toBe(200)
  })

  it("a malformed id is a 400 and an unknown id a 404", async () => {
    as(U.admin, ORG_A)
    expect((await rejected("not-a-uuid")).status).toBe(400)
    expect((await file("not-a-uuid")).status).toBe(400)
    expect((await rejected("00000000-0000-4000-8000-00000000ffff")).status).toBe(404)
    expect((await file("00000000-0000-4000-8000-00000000ffff")).status).toBe(404)
  })
})
