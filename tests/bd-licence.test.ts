/** Business Development follows the same licence rule as every other module: once it has ended, records can be read but not changed. */
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { eq } from "drizzle-orm"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const { who, created } = vi.hoisted(() => ({
  who: { userId: null as string | null, orgId: null as string | null },
  created: [] as Array<Record<string, unknown>>,
}))

vi.mock("server-only", () => ({}))
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: () => unknown) => fn }))
vi.mock("next/headers", () => ({ headers: async () => new Headers() }))
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND")
  },
  redirect: (to: string) => {
    throw new Error(`NEXT_REDIRECT ${to}`)
  },
}))
vi.mock("@/lib/audit", () => ({ audit: async () => {} }))
vi.mock("@/db/bootstrap", async (orig) => ({ ...(await orig<typeof import("@/db/bootstrap")>()), ensureDatabase: async () => {} }))
vi.mock("@/lib/auth", () => ({
  getAuth: () => ({
    api: {
      createUser: async ({ body }: { body: Record<string, unknown> }) => {
        created.push(body)
        const { getDb } = await import("@/db")
        const { user } = await import("@/db/schema")
        const id = `demo-u-${crypto.randomUUID()}`
        const dup = await getDb()
          .select()
          .from(user)
          .where(eq(user.email, String(body.email)))
        if (dup.length) throw new Error("User already exists")
        await getDb()
          .insert(user)
          .values({ id, name: String(body.name), email: String(body.email), emailVerified: false, role: String(body.role) })
        return { user: { id, email: body.email } }
      },
      getSession: async () => {
        if (!who.userId) return null
        const { getDb } = await import("@/db")
        const { user } = await import("@/db/schema")
        const [u] = await getDb().select().from(user).where(eq(user.id, who.userId))
        return { user: { ...u, banned: false }, session: { id: "s", activeOrganisationId: who.orgId, impersonatedBy: null } }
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
    withUserContext: async (_u: string, a: unknown, b?: unknown) =>
      (typeof a === "function" ? a : (b as (tx: unknown) => Promise<unknown>))(db()),
  }
})

import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import {
  createCompany,
  enquiryDefaults,
  hasUnpaidInvoice,
  listArchivedBdRecords,
  listCompanies,
  paymentDefaults,
  settingsRows,
} from "@/lib/business-development/service"
import { grantDemoLicence } from "@/lib/licence/service"

const DEMO_ORG = "00000000-0000-4000-8000-0000000000d1"
const CUSTOMER_ORG = "00000000-0000-4000-8000-0000000000d2"
const DAY = 24 * 60 * 60 * 1000

let client: PGlite
let db: Db
const as = (userId: string | null, orgId: string | null = null) => {
  who.userId = userId
  who.orgId = orgId
}

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await db.insert(s.organisations).values([
    { id: DEMO_ORG, name: "Demo · Acme", slug: "demo-acme", status: "active" },
    { id: CUSTOMER_ORG, name: "Customer", slug: "customer-d2", status: "active" },
  ])
  await db.insert(s.user).values([
    { id: "d-owner", name: "Demo owner", email: "d-owner@example.com", emailVerified: false, role: "viewer" },
    { id: "c-owner", name: "Customer owner", email: "c-owner@example.com", emailVerified: true, role: "viewer" },
  ])
  await db.insert(s.organisationMembers).values([
    { organisationId: DEMO_ORG, userId: "d-owner", role: "owner", isDefault: true },
    { organisationId: CUSTOMER_ORG, userId: "c-owner", role: "owner", isDefault: true },
  ])
})
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})
beforeEach(async () => {
  as(null)
  created.length = 0
  delete process.env.DEMO_SIGNUP
  delete process.env.MEPTOR_CLIENT_PROFILE
  delete process.env.LICENCE_ENFORCEMENT
  await db.delete(s.licenceEvents)
  await db.delete(s.organisationLicences)
})



describe("Business Development after the licence ended", () => {
  const save = (name: string) => createCompany({ name } as never)
  it("still shows records but refuses every change, and works again after renewal", async () => {
    await db.insert(s.organisationSettings).values({ organisationId: DEMO_ORG }).onConflictDoNothing()
    as("d-owner", DEMO_ORG)
    expect((await grantDemoLicence(db as never, { organisationId: DEMO_ORG, userId: "d-owner", customerName: "Demo" })).ok).toBe(true)
    await save("Before Ltd")
    await db.update(s.organisationLicences).set({ expiresAt: new Date(Date.now() - 3 * DAY) })
    await expect(save("After Ltd")).rejects.toMatchObject({ name: "LicenceError" })
    expect((await db.select().from(s.bdCompanies)).map((c) => c.name)).toEqual(["Before Ltd"])
    for (const read of [listCompanies, settingsRows, listArchivedBdRecords, enquiryDefaults, paymentDefaults, hasUnpaidInvoice])
      await expect((read as () => Promise<unknown>)(), read.name).resolves.toBeDefined()
    await db.update(s.organisationLicences).set({ expiresAt: new Date(Date.now() + 3 * DAY) })
    await save("Renewed Ltd")
  })
  it("changes nothing for a customer without a trial or plan licence while enforcement is off", async () => {
    await db.insert(s.organisationSettings).values({ organisationId: CUSTOMER_ORG }).onConflictDoNothing()
    as("c-owner", CUSTOMER_ORG)
    await save("Customer company")
  })
})
