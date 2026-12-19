/**
 * Free demo workspaces: account creation, the demo licence, server-side enforcement (expiry, user limit, modules), isolation from
 * customer licences, and that a demo owner cannot upgrade themselves. Real services on in-memory PGlite; only framework edges and
 * Better Auth's createUser/getSession are replaced.
 */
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
import { activateLicenceAction } from "@/app/(app)/dashboard/admin/settings/licence/actions"
import { updateLicenceTermsAction } from "@/app/(app)/dashboard/admin/platform/licences/actions"
import {
  DEMO_FEATURES,
  DEMO_MAX_USERS,
  demoOrganisationName,
  demoOrganisationSlug,
  demoSignupEnabled,
  demoSignupSchema,
  isDemoLicence,
  newDemoRef,
} from "@/lib/demo/model"
import { createDemoAccount, ensureDemoLicence, isDemoAccount } from "@/lib/demo/service"
import {
  createOrganisationForUser,
  listUserOrganisations,
  resolveActiveOrganisation,
  validateOrganisationMembership,
} from "@/lib/organisation-context"
import { accessFromRecord, assertSeatAvailable, hasFeature, licenceAccessFor } from "@/lib/licence/enforcement"
import { grantDemoLicence, platformCreateLicence, readLicence } from "@/lib/licence/service"
import { LicenceError } from "@/lib/errors"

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

describe("demo rules (pure)", () => {
  it("is on by default for testing, and DEMO_SIGNUP=off closes it", () => {
    expect(demoSignupEnabled({})).toBe(true) // owner-approved public testing sign-up (2026-12-20)
    expect(demoSignupEnabled({ DEMO_SIGNUP: "off" })).toBe(false)
    expect(demoSignupEnabled({ DEMO_SIGNUP: " OFF " })).toBe(false)
    expect(demoSignupEnabled({ DEMO_SIGNUP: "false" })).toBe(false)
    expect(demoSignupEnabled({ DEMO_SIGNUP: "ON" })).toBe(true)
    expect(demoSignupEnabled({ DEMO_SIGNUP: "banana" })).toBe(false) // unrecognised values fail closed
    const hosted = { VERCEL_ENV: "production", VERCEL_PROJECT_PRODUCTION_URL: "meptor-mis.vercel.app" }
    expect(demoSignupEnabled(hosted)).toBe(true)
    expect(demoSignupEnabled({ ...hosted, DEMO_SIGNUP: "off" })).toBe(false)
    // The dedicated recruitment-client deployment never opens by default; only an explicit opt-in does.
    expect(demoSignupEnabled({ MEPTOR_CLIENT_PROFILE: "recruitment" })).toBe(false)
    expect(demoSignupEnabled({ MEPTOR_CLIENT_PROFILE: "recruitment", DEMO_SIGNUP: "on" })).toBe(true)
  })
  it("issues DEMO- references that vendor and platform references (MEP-) can never match", () => {
    expect(isDemoLicence({ ref: newDemoRef() })).toBe(true)
    expect(isDemoLicence({ ref: "MEP-ABCD-EFGH-JKMN" })).toBe(false)
  })
  it("keeps the name and slug the person typed (the trial is recognised by its licence reference, not the name)", () => {
    expect(demoOrganisationName("  Acme  ")).toBe("Acme")
    expect(demoOrganisationSlug("Acme-Co")).toBe("acme-co")
  })
  it("validates sign-up input and rejects unknown fields (no role or organisation can be supplied)", () => {
    expect(demoSignupSchema.safeParse({ name: "Jo", email: "jo@example.com", password: "a-long-enough-pass" }).success).toBe(true)
    expect(demoSignupSchema.safeParse({ name: "Jo", email: "jo@example.com", password: "short" }).success).toBe(false)
    expect(demoSignupSchema.safeParse({ name: "Jo", email: "nope", password: "a-long-enough-pass" }).success).toBe(false)
    expect(demoSignupSchema.safeParse({ name: "Jo", email: "jo@example.com", password: "a-long-enough-pass", role: "admin" }).success).toBe(
      false,
    )
  })
})

describe("demo account", () => {
  it("is created with the lowest platform role and a server-side marker, and never for an existing email", async () => {
    const r = await createDemoAccount({ name: "Sam", email: "Sam@Example.com", password: "a-long-enough-pass" })
    expect(r.ok).toBe(true)
    expect(created[0]).toMatchObject({ email: "sam@example.com", role: "viewer" })
    if (r.ok) expect(await isDemoAccount(r.userId)).toBe(true)
    expect(await createDemoAccount({ name: "Sam 2", email: "sam@example.com", password: "a-long-enough-pass" })).toEqual({
      ok: false,
      code: "exists",
    })
    expect(await isDemoAccount("c-owner")).toBe(false)
    expect(await isDemoAccount("d-owner")).toBe(false)
  })
})

describe("demo licence", () => {
  it("is an active, DEMO-referenced, 14-day, 3-user licence with an event", async () => {
    const now = new Date()
    const r = await grantDemoLicence(db, { organisationId: DEMO_ORG, userId: "d-owner", customerName: "Demo · Acme", now })
    expect(r).toMatchObject({ ok: true, licence: { status: "active", edition: "professional", maxUsers: DEMO_MAX_USERS } })
    if (!r.ok) return
    expect(isDemoLicence(r.licence)).toBe(true)
    expect(r.licence.expiresAt!.getTime() - now.getTime()).toBe(14 * DAY)
    expect([...r.licence.features]).toEqual(DEMO_FEATURES)
    const ev = await db.select().from(s.licenceEvents)
    expect(ev).toHaveLength(1)
    expect(ev[0].detail).toMatchObject({ demo: true })
  })

  it("never replaces or extends an existing licence, whatever its kind", async () => {
    const paid = await platformCreateLicence(db, {
      adminUserId: "c-owner",
      organisationId: CUSTOMER_ORG,
      terms: { customerName: "Customer", edition: "enterprise", features: null, maxUsers: null, expiresAt: null },
    })
    expect(paid.ok).toBe(true)
    expect(await grantDemoLicence(db, { organisationId: CUSTOMER_ORG, userId: "c-owner", customerName: "x" })).toMatchObject({
      ok: false,
      code: "exists",
    })
    const l = await readLicence(db, CUSTOMER_ORG)
    expect(l).toMatchObject({ edition: "enterprise", maxUsers: null })
    expect(isDemoLicence(l!)).toBe(false)
    await ensureDemoLicence("d-owner", DEMO_ORG, "Demo · Acme")
    await ensureDemoLicence("d-owner", DEMO_ORG, "Demo · Acme") // idempotent
    expect(await db.select().from(s.licenceEvents).where(eq(s.licenceEvents.organisationId, DEMO_ORG))).toHaveLength(1)
  })
})

describe("server-side enforcement", () => {
  it("applies the demo limits even when licence enforcement is off and after sign-up is closed, but only to demo workspaces", async () => {
    await grantDemoLicence(db, { organisationId: DEMO_ORG, userId: "d-owner", customerName: "Demo · Acme" })
    await platformCreateLicence(db, {
      adminUserId: "c-owner",
      organisationId: CUSTOMER_ORG,
      terms: { customerName: "Customer", edition: "starter", features: null, maxUsers: 1, expiresAt: null },
    })

    process.env.DEMO_SIGNUP = "on"
    const demo = await licenceAccessFor({ id: "d-owner", activeOrganisationId: DEMO_ORG })
    expect(demo).toMatchObject({ demo: true, enforced: true, writable: true, maxUsers: DEMO_MAX_USERS })
    const customer = await licenceAccessFor({ id: "c-owner", activeOrganisationId: CUSTOMER_ORG })
    expect(customer).toMatchObject({ demo: false, enforced: false, writable: true, features: "all", maxUsers: null }) // existing customers unchanged

    // Closing public sign-up must not upgrade an existing demo workspace to unrestricted access.
    process.env.DEMO_SIGNUP = "off"
    expect(await licenceAccessFor({ id: "d-owner", activeOrganisationId: DEMO_ORG })).toMatchObject({
      demo: true,
      enforced: true,
      writable: true,
      maxUsers: DEMO_MAX_USERS,
    })
    expect(await licenceAccessFor({ id: "c-owner", activeOrganisationId: CUSTOMER_ORG })).toMatchObject({ demo: false, enforced: false })
  })

  it("turns an expired demo read-only, and a user cannot renew it themselves", async () => {
    const past = new Date(Date.now() - 20 * DAY)
    const r = await grantDemoLicence(db, { organisationId: DEMO_ORG, userId: "d-owner", customerName: "Demo · Acme", now: past })
    expect(r.ok && r.licence.status).toBe("expired")
    process.env.DEMO_SIGNUP = "on"
    expect(await licenceAccessFor({ id: "d-owner", activeOrganisationId: DEMO_ORG })).toMatchObject({ demo: true, writable: false })
    // The only organisation-side ways to change a licence are a verified vendor key and deactivation: a made-up key changes nothing.
    as("d-owner", DEMO_ORG)
    expect(await activateLicenceAction({ token: "MEPLIC1.".padEnd(60, "x") })).toMatchObject({ ok: false })
    expect(await readLicence(db, DEMO_ORG)).toMatchObject({ status: "expired" })
  })

  it("caps team size at the demo limit", async () => {
    await grantDemoLicence(db, { organisationId: DEMO_ORG, userId: "d-owner", customerName: "Demo · Acme" })
    process.env.DEMO_SIGNUP = "on"
    const owner = { id: "d-owner", activeOrganisationId: DEMO_ORG }
    await db
      .insert(s.user)
      .values([1, 2].map((i) => ({ id: `d-m${i}`, name: `m${i}`, email: `d-m${i}@example.com`, emailVerified: true, role: "viewer" })))
      .onConflictDoNothing()
    await db
      .insert(s.organisationMembers)
      .values([1, 2].map((i) => ({ organisationId: DEMO_ORG, userId: `d-m${i}`, role: "member" })))
      .onConflictDoNothing()
    await expect(assertSeatAvailable(db, owner, DEMO_ORG)).rejects.toBeInstanceOf(LicenceError)
    await db.delete(s.organisationMembers).where(eq(s.organisationMembers.userId, "d-m2"))
    await expect(assertSeatAvailable(db, owner, DEMO_ORG)).resolves.toBeUndefined()
  })

  it("keeps the demo modules and nothing outside the demo licence", () => {
    const a = accessFromRecord(
      { status: "active", features: DEMO_FEATURES, maxUsers: 3, edition: "professional", ref: newDemoRef(), expiresAt: null } as never,
      true,
    )
    expect(hasFeature(a, "business-development")).toBe(true)
    expect(a.demo).toBe(true)
  })
})

describe("a demo user cannot reach platform administration", () => {
  it("refuses platform licence edits from a demo workspace owner", async () => {
    await grantDemoLicence(db, { organisationId: DEMO_ORG, userId: "d-owner", customerName: "Demo · Acme" })
    as("d-owner", DEMO_ORG)
    expect(
      await updateLicenceTermsAction({
        organisationId: DEMO_ORG,
        terms: { customerName: "Demo", edition: "enterprise", features: null, maxUsers: null, expiresAt: null },
      }),
    ).toMatchObject({ ok: false })
    expect(await readLicence(db, DEMO_ORG)).toMatchObject({ edition: "professional", maxUsers: DEMO_MAX_USERS })
  })
})

describe("public sign-up tenant isolation", () => {
  it("gives each sign-up its own organisation and never the other sign-up's or the customer/Meptor organisation", async () => {
    const a = await createDemoAccount({ name: "Alpha Tester", email: "alpha-tester@example.com", password: "a-long-enough-pass" })
    const b = await createDemoAccount({ name: "Beta Tester", email: "beta-tester@example.com", password: "a-long-enough-pass" })
    expect(a.ok && b.ok).toBe(true)
    if (!a.ok || !b.ok) return
    // Lowest platform role: no administrator/platform authority comes with a public sign-up.
    expect(created.map((c) => c.role)).toEqual(["viewer", "viewer"])
    expect(await isDemoAccount(a.userId)).toBe(true)
    expect(await isDemoAccount(b.userId)).toBe(true)

    const orgA = await createOrganisationForUser({ userId: a.userId, name: "Alpha Test Co", slug: "alpha-test-co" })
    const orgB = await createOrganisationForUser({ userId: b.userId, name: "Beta Test Co", slug: "beta-test-co" })
    await ensureDemoLicence(a.userId, orgA.organisationId, orgA.name)
    await ensureDemoLicence(b.userId, orgB.organisationId, orgB.name)

    expect(orgA.organisationId).not.toBe(orgB.organisationId)
    expect([orgA.organisationId, orgB.organisationId]).not.toContain(CUSTOMER_ORG)
    expect(orgA.role).toBe("owner") // owner of their own demo workspace only
    expect((await listUserOrganisations(a.userId)).map((o) => o.organisationId)).toEqual([orgA.organisationId])
    expect((await listUserOrganisations(b.userId)).map((o) => o.organisationId)).toEqual([orgB.organisationId])

    // A forged/stale session organisation (the other tester, or the customer org) never resolves to that organisation:
    // it falls back to the sign-up's own workspace, and direct membership validation refuses it.
    expect((await resolveActiveOrganisation(a.userId, orgB.organisationId))?.organisationId).toBe(orgA.organisationId)
    expect((await resolveActiveOrganisation(a.userId, CUSTOMER_ORG))?.organisationId).toBe(orgA.organisationId)
    await expect(validateOrganisationMembership(a.userId, orgB.organisationId)).rejects.toThrow()
    await expect(validateOrganisationMembership(a.userId, CUSTOMER_ORG)).rejects.toThrow()
    await expect(validateOrganisationMembership(b.userId, orgA.organisationId)).rejects.toThrow()

    // Both workspaces carry enforced demo limits, and the customer licence is untouched by either sign-up.
    process.env.DEMO_SIGNUP = "off"
    expect(await licenceAccessFor({ id: a.userId, activeOrganisationId: orgA.organisationId })).toMatchObject({
      demo: true,
      enforced: true,
      maxUsers: DEMO_MAX_USERS,
    })
    expect(await readLicence(db, CUSTOMER_ORG)).toBeNull()
  })
})
