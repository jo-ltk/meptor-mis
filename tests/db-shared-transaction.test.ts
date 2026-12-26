/**
 * A built server holds the database module more than once (one copy for pages and actions, one for API routes), while the connection and
 * getAuth() are shared. Code in one copy must see the transaction the other copy has open: with a single connection it otherwise waits
 * for the connection its own caller is holding, for ever ("Reset password" hung, and the whole server with it).
 */
import { PGlite } from "@electric-sql/pglite"
import { sql } from "drizzle-orm"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, expect, it, vi } from "vitest"
import type { Db } from "@/db"

vi.hoisted(() => {
  process.env.DATABASE_IDENTITY_HMAC_KEY = "ab".repeat(32)
})
vi.mock("server-only", () => ({}))

const client = new PGlite()
const load = async () => {
  vi.resetModules()
  return { db: await import("@/db"), rls: await import("@/db/rls") }
}
let first: Awaited<ReturnType<typeof load>>
let second: Awaited<ReturnType<typeof load>>

beforeAll(async () => {
  first = await load()
  second = await load()
  first.db.setDbForTests(drizzle({ client }) as unknown as Db)
})
afterAll(() => client.close())

const inTime = <T>(work: Promise<T>) =>
  Promise.race([work, new Promise<string>((resolve) => setTimeout(() => resolve("still waiting"), 1500))])

it("the other copy of the module uses the transaction that is open", async () => {
  expect(second.rls.withUserContext).not.toBe(first.rls.withUserContext)
  const answers = await first.rls.withUserContext("u1", "o1", async (tx) => {
    await tx.execute(sql`CREATE TEMP TABLE open_work (n int) ON COMMIT DROP`)
    return [
      await inTime(second.db.getDb().execute(sql`SELECT count(*) FROM open_work`).then(() => "answered")),
      await inTime(second.rls.withUserContext("u1", "o1", async () => "answered")),
    ]
  })
  expect(answers).toEqual(["answered", "answered"])
})

it("still refuses to switch person or organisation inside it, and closes with it", async () => {
  await first.rls.withUserContext("u1", "o1", async () => {
    await expect(second.rls.withUserContext("u2", async () => "x")).rejects.toThrow("user context conflict")
    await expect(second.rls.withUserContext("u1", "o2", async () => "x")).rejects.toThrow("organisation context conflict")
  })
  expect(await inTime(second.rls.withUserContext("u2", "o2", async () => "own transaction"))).toBe("own transaction")
})
