import { randomUUID } from "node:crypto"
import { and, eq } from "drizzle-orm"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { auditLogs, leadSources, stageDefinitions, user } from "@/db/schema"
import { appUrl, authUrl, ensureVerified, ownerClient } from "./env"

// Modules read DATABASE_URL lazily; point them at the disposable test database (restricted roles) before first use.
let getAuthDb: typeof import("@/db").getAuthDb
let closeDb: typeof import("@/db").closeDb
let withUserContext: typeof import("@/db/rls").withUserContext
let audit: typeof import("@/lib/audit").audit
let createOrganisationForUser: typeof import("@/lib/organisation-context").createOrganisationForUser
let resolveActiveOrganisation: typeof import("@/lib/organisation-context").resolveActiveOrganisation

/**
 * Regression for Milestone 2: (1) the first administrator's audit row needs an organisation (RLS) and must be written,
 * (2) a new organisation gets its own default stages/sources, (3) two organisations never see each other's configuration.
 */
describe("M2 organisation defaults and initial-admin audit (real PostgreSQL)", () => {
  const a = `m27_a_${randomUUID()}`
  const b = `m27_b_${randomUUID()}`
  const nobody = `m27_n_${randomUUID()}`
  let orgA = ""
  let orgB = ""
  let owner: ReturnType<typeof ownerClient>

  beforeAll(async () => {
    await ensureVerified()
    process.env.DATABASE_URL = appUrl
    process.env.AUTH_DATABASE_URL = authUrl
    process.env.DATABASE_IDENTITY_HMAC_KEY ??= "79c6625a68e0230944f4e2d95eed936a7579091d66ee67cb66923e398baf09c1"
    process.env.DATABASE_IDENTITY_KEY_ID ??= "v1"
    ;({ getAuthDb, closeDb } = await import("@/db"))
    ;({ withUserContext } = await import("@/db/rls"))
    ;({ audit } = await import("@/lib/audit"))
    ;({ createOrganisationForUser, resolveActiveOrganisation } = await import("@/lib/organisation-context"))
    const now = new Date()
    await getAuthDb()
      .insert(user)
      .values(
        [a, b, nobody].map((id) => ({
          id,
          name: id,
          email: `${id}@example.com`,
          emailVerified: true,
          role: "admin",
          createdAt: now,
          updatedAt: now,
        })),
      )
    owner = ownerClient(1)
    const hex = process.env.DATABASE_IDENTITY_HMAC_KEY
    if (!hex) throw new Error("DATABASE_IDENTITY_HMAC_KEY is required for PostgreSQL tests.")
    await owner`INSERT INTO identity_verification_keys (key_id, secret) VALUES ('v1', ${Buffer.from(hex, "hex")}) ON CONFLICT (key_id) DO UPDATE SET secret = excluded.secret`
  })

  afterAll(async () => {
    for (const o of [orgA, orgB]) if (o) await owner`DELETE FROM organisations WHERE id = ${o}`
    for (const id of [a, b, nobody]) await getAuthDb().delete(user).where(eq(user.id, id))
    await owner.end({ timeout: 5 })
    await closeDb()
  })

  it("seeds stages and sources for each new organisation (second org must not collide with the first)", async () => {
    orgA = (await createOrganisationForUser({ userId: a, name: "M27 A", slug: `m27-a-${randomUUID().slice(0, 8)}` })).organisationId
    orgB = (await createOrganisationForUser({ userId: b, name: "M27 B", slug: `m27-b-${randomUUID().slice(0, 8)}` })).organisationId
    for (const [u, o] of [
      [a, orgA],
      [b, orgB],
    ] as const) {
      const stages = await withUserContext(u, o, (tx) => tx.select().from(stageDefinitions).where(eq(stageDefinitions.organisationId, o)))
      const sources = await withUserContext(u, o, (tx) => tx.select().from(leadSources).where(eq(leadSources.organisationId, o)))
      expect(stages.length).toBeGreaterThan(0)
      expect(sources.length).toBeGreaterThan(0)
    }
  })

  it("isolates configuration: org A cannot read org B's stages", async () => {
    const seen = await withUserContext(a, orgA, (tx) => tx.select().from(stageDefinitions).where(eq(stageDefinitions.organisationId, orgB)))
    expect(seen).toEqual([])
  })

  it("writes the initial-administrator audit row inside the organisation, and refuses an org-less audit", async () => {
    await audit({
      organisationId: orgA,
      userId: a,
      userEmail: `${a}@example.com`,
      action: "setup.initial_admin",
      entity: "user",
      entityId: a,
    })
    const rows = await owner`select organisation_id from audit_logs where action = 'setup.initial_admin' and entity_id = ${a}`
    expect(rows).toHaveLength(1)
    expect(rows[0].organisation_id).toBe(orgA)
    // No organisation membership -> no tenant context -> the audit must fail loudly, never be dropped or faked.
    await expect(audit({ userId: nobody, action: "setup.initial_admin", entity: "user", entityId: nobody })).rejects.toThrow()
    const none = await withUserContext(a, orgA, (tx) =>
      tx
        .select()
        .from(auditLogs)
        .where(and(eq(auditLogs.entityId, nobody))),
    )
    expect(none).toEqual([])
  })

  it("a user without an organisation resolves to no active organisation (onboarding trigger)", async () => {
    expect(await resolveActiveOrganisation(nobody, null)).toBeNull()
    expect(await resolveActiveOrganisation(a, null)).toMatchObject({ organisationId: orgA })
  })
})
