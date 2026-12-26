/**
 * Business Development reads used while rendering (bdRead in src/lib/business-development/shared.ts, re-exported via service.ts) are loaded once per
 * read-only request and never shared across requests, users, server actions or calls without a request id.
 * Uses PGlite (in-memory PostgreSQL); no shared database is touched.
 */
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const { authState, headerState } = vi.hoisted(() => ({
  authState: { currentUser: { id: "memo-admin", name: "Memo Admin", email: "memo-admin@example.com", role: "admin" } },
  headerState: { current: new Headers() },
}))

vi.mock("next/headers", () => ({ headers: async () => headerState.current }))
vi.mock("server-only", () => ({}))
vi.mock("@/lib/session", async () => {
  const { can } = await import("@/lib/permissions")
  class PermissionError extends Error {}
  class SessionEndedError extends PermissionError {}
  return {
    PermissionError,
    SessionEndedError,
    ModuleDisabledError: class extends Error {},
    getCurrentUser: async () => authState.currentUser,
    getRequestUser: () => undefined,
    withRequestUser: async (_user: unknown, fn: () => Promise<unknown>) => fn(),
    requirePermission: async (permission: Parameters<typeof can>[1]) => {
      if (!can(authState.currentUser.role, permission)) throw new PermissionError("Forbidden")
      return authState.currentUser
    },
  }
})

import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { REQUEST_ID_HEADER } from "@/lib/request-id"
import { bdWaiting, createCompany, dashboardData, listCompanies } from "@/lib/business-development/service"
import { withActiveOrganisationContext } from "@/lib/organisation-context"
import { ensureTestUserWithOrg } from "./helpers/tenant-fixture"

let client: PGlite
let n = 0
const addCompany = () =>
  createCompany({
    name: `Memo Company ${++n}`,
    industry: "Technology",
    contact: "Memo Contact",
    phone: "+91 99999 00000",
    email: `memo${n}@example.com`,
    address: "1 Test Street",
    notes: "bdRead test",
  })
const inRequest = (id: string, extra: Record<string, string> = {}) => {
  headerState.current = new Headers({ [REQUEST_ID_HEADER]: id, cookie: "mis.session_token=memo", ...extra })
}

beforeAll(async () => {
  client = new PGlite()
  const db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await ensureTestUserWithOrg(db, authState.currentUser)
})

afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})

beforeEach(() => {
  headerState.current = new Headers()
})

describe("bdRead request memo", () => {
  it("loads once per read-only request (both render passes see the same data)", async () => {
    inRequest("req-1")
    const first = await listCompanies()
    await addCompany()
    expect(await listCompanies()).toBe(first)
    const d1 = await dashboardData()
    expect(await dashboardData()).toBe(d1)
  })

  it("does not freeze when a read inside a transaction was already asked for outside it", async () => {
    inRequest("req-freeze")
    const user = authState.currentUser
    let opened!: () => void, go!: () => void
    const isOpen = new Promise<void>((r) => (opened = r)), started = new Promise<void>((r) => (go = r))
    const badges = withActiveOrganisationContext(user.id, null, async () => {
      opened()
      await started
      // Fails inside the transaction, which frees the connection again.
      return Promise.race([bdWaiting(), new Promise<never>((_, no) => setTimeout(() => no(new Error("frozen")), 3_000))])
    })
    await isOpen
    const page = bdWaiting() // queues for the one connection the badges hold
    go()
    expect(await badges).toEqual(await page)
  })

  it("never shares across requests or users", async () => {
    inRequest("req-2")
    const before = await listCompanies()
    await addCompany()
    inRequest("req-3")
    expect((await listCompanies()).length).toBe(before.length + 1)
    inRequest("req-3", { cookie: "mis.session_token=someone-else" })
    const other = await listCompanies()
    inRequest("req-3")
    expect(other).not.toBe(await listCompanies())
  })

  it("always reads afresh in server actions and without a request id", async () => {
    inRequest("req-4", { "next-action": "abc" })
    const a = await listCompanies()
    await addCompany()
    expect((await listCompanies()).length).toBe(a.length + 1)
    headerState.current = new Headers()
    const b = await listCompanies()
    await addCompany()
    expect((await listCompanies()).length).toBe(b.length + 1)
  })

  it("keeps different arguments apart", async () => {
    inRequest("req-5")
    await addCompany()
    const all = await listCompanies()
    const filtered = await listCompanies(`Memo Company ${n}`)
    expect(filtered).not.toBe(all)
    expect(filtered.length).toBeLessThanOrEqual(all.length)
  })
})
