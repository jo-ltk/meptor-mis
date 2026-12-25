/**
 * An import must never hold the database for its whole length. The server has one connection per instance: while a file was downloaded and
 * read, or 2,000 rows were saved, inside one transaction, every other request waited, gave up and had the connection replaced, which
 * then broke the import itself ("Server busy", nothing saved). Runs the real server actions; only the session and storage are stand-ins.
 */
import { PGlite } from "@electric-sql/pglite"
import { sql } from "drizzle-orm"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { ensureTestUserWithOrg } from "./helpers/tenant-fixture"

const h = vi.hoisted(() => ({ file: new Uint8Array(), readInTransaction: [] as boolean[], parsedInTransaction: [] as boolean[] }))
/** The organisation the default stages belong to. */
const ORG = "00000000-0000-4000-8000-000000000001"
const USER = { id: "steps", name: "Steps", email: "steps@example.com", role: "admin", orgRole: "admin", activeOrganisationId: ORG }

vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: () => unknown) => fn }))
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }))
vi.mock("@/lib/session", () => ({
  PermissionError: class extends Error {},
  SessionEndedError: class extends Error {},
  getCurrentUser: async () => USER,
  withRequestUser: async (_: unknown, fn: () => Promise<unknown>) => fn(),
  requirePermission: async () => USER,
}))
vi.mock("@/lib/storage", async (original) => ({
  ...(await original<typeof import("@/lib/storage")>()),
  verifyUploadToken: () => true,
  getStorage: () => ({
    read: async () => {
      h.readInTransaction.push((await import("@/db/rls")).hasVerifiedContext())
      return h.file
    },
  }),
}))
vi.mock("@/lib/imports/parse", async (original) => {
  const real = await original<typeof import("@/lib/imports/parse")>()
  return {
    ...real,
    parseFile: async (...args: Parameters<typeof real.parseFile>) => {
      h.parsedInTransaction.push((await import("@/db/rls")).hasVerifiedContext())
      return real.parseFile(...args)
    },
  }
})

import { analyzeUpload, commitImport, validateImport } from "@/app/(app)/dashboard/imports/actions"
import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { suggestMapping } from "@/lib/imports/fields"

const HEAD = ["external_id", "enquiry_date", "candidate_name", "phone"]
const csv = (n: number, tag: string) =>
  new TextEncoder().encode([HEAD.join(","), ...Array.from({ length: n }, (_, i) => `${tag}${i},01/11/2026,Person ${tag}${i},98471${String(i).padStart(5, "0")}`)].join("\n"))
const upload = { key: "k", token: "t", expiresAt: Date.now() + 60_000, filename: "list.csv" }
const checkInput = { ...upload, dataType: "candidate" as const, sheetName: null, columnMap: suggestMapping("candidate", HEAD), dateFormat: "DMY" as const, defaultCurrency: null, reportingDate: "2026-12-24" }
const saveInput = (batchId: string) => ({ batchId, includeRowIds: [], includeAllDuplicates: true, applyUpdates: true, acknowledgeDuplicateFile: true })
const good = <T,>(r: { ok: true; data: T } | { ok: false; error: string }): T => {
  if (!r.ok) throw new Error(r.error)
  return r.data
}

let client: PGlite, db: Db
beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await ensureTestUserWithOrg(db, USER, ORG)
}, 120_000)
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})
beforeEach(() => {
  h.readInTransaction = []
  h.parsedInTransaction = []
})

describe("an import works in short steps", () => {
  it("downloads and reads the file while no transaction is open", async () => {
    h.file = csv(3, "A")
    good(await analyzeUpload(upload))
    good(await validateImport(checkInput))
    expect(h.readInTransaction).toEqual([false, false])
    expect(h.parsedInTransaction).toEqual([false, false])
  })

  it("keeps every finished group of rows while the rest is still being saved", async () => {
    h.file = csv(350, "B")
    const { batchId } = good(await validateImport(checkInput))
    const seen = new Set<number>()
    let saving = true
    // PGlite runs one transaction at a time: this query only gets an answer between two of them.
    const watch = (async () => {
      while (saving) {
        const { rows } = await client.query<{ n: number }>(`select count(*)::int n from leads where external_id like 'B%'`)
        seen.add(rows[0].n)
        await new Promise((r) => setTimeout(r, 1))
      }
    })()
    const result = good(await commitImport(saveInput(batchId)).finally(() => (saving = false)))
    await watch
    expect(result).toMatchObject({ inserted: 350, complete: true })
    expect([...seen].filter((n) => n > 0 && n < 350)).not.toEqual([])
  })

  it("saving a finished import again changes nothing", async () => {
    h.file = csv(5, "C")
    const { batchId } = good(await validateImport(checkInput))
    good(await commitImport(saveInput(batchId)))
    expect(await commitImport(saveInput(batchId))).toMatchObject({ ok: false, error: expect.stringContaining("already been saved") })
    const [{ n }] = (await db.execute(sql`select count(*)::int n from leads where external_id like 'C%'`) as unknown as { rows: { n: number }[] }).rows
    expect(n).toBe(5)
  })

  it("a check that fails leaves no half-stored import behind", async () => {
    h.file = new TextEncoder().encode(HEAD.join(","))
    const before = await db.select({ id: s.importBatches.id }).from(s.importBatches)
    expect(await validateImport(checkInput)).toMatchObject({ ok: false, error: expect.stringContaining("no data rows") })
    expect(await db.select({ id: s.importBatches.id }).from(s.importBatches)).toHaveLength(before.length)
  })
})
