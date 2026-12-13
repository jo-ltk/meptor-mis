import { createHash, randomUUID } from "node:crypto"
import { eq } from "drizzle-orm"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { closeDb, getAuthDb } from "@/db"
import { ensureDatabase } from "@/db/bootstrap"
import { withUserContext } from "@/db/rls"
import { ownerClient, ensureVerified } from "./env"
import {
  organisationInvitations,
  organisationSettings,
  session,
  user,
} from "@/db/schema"
import {
  createOrganisationForUser,
  OrganisationAccessError,
  OrganisationConflictError,
  switchActiveOrganisation,
} from "@/lib/organisation-context"

describe("M2.5 organisation onboarding, switching & invitation RLS (real PostgreSQL)", () => {
  const userAId = `m25_user_a_${randomUUID()}`
  const userBId = `m25_user_b_${randomUUID()}`
  const sessionAId = `m25_sess_a_${randomUUID()}`
  const slugA = `m25-company-a-${randomUUID().slice(0, 8)}`
  const slugB = `m25-company-b-${randomUUID().slice(0, 8)}`
  let orgAId = ""
  let orgBId = ""
  let owner: ReturnType<typeof ownerClient>

  beforeAll(async () => {
    await ensureDatabase()
    await ensureVerified()
    // The auth-owned tables (user, session) are seeded through the auth role.
    const auth = getAuthDb()
    const now = new Date()
    await auth.insert(user).values([
      {
        id: userAId,
        name: "M25 User A",
        email: `${userAId}@example.com`,
        emailVerified: true,
        role: "admin",
        createdAt: now,
        updatedAt: now,
      },
      {
        id: userBId,
        name: "M25 User B",
        email: `${userBId}@example.com`,
        emailVerified: true,
        role: "admin",
        createdAt: now,
        updatedAt: now,
      },
    ])
    await auth.insert(session).values({
      id: sessionAId,
      userId: userAId,
      token: `tok_${sessionAId}`,
      expiresAt: new Date(Date.now() + 86_400_000),
      createdAt: now,
      updatedAt: now,
    })
    owner = ownerClient(1)
    // Register the signed identity key used by withUserContext for RLS scoping.
    const hexKey = process.env.DATABASE_IDENTITY_HMAC_KEY
    if (!hexKey) throw new Error("DATABASE_IDENTITY_HMAC_KEY is required for PostgreSQL tests.")
    await owner`INSERT INTO identity_verification_keys (key_id, secret) VALUES ('v1', ${Buffer.from(hexKey, "hex")}) ON CONFLICT (key_id) DO UPDATE SET secret = excluded.secret`
  })

  afterAll(async () => {
    // Cleanup uses the owner role: tenant tables are not writable by the runtime role.
    if (orgAId) await owner`DELETE FROM organisations WHERE id = ${orgAId}`
    if (orgBId) await owner`DELETE FROM organisations WHERE id = ${orgBId}`
    await getAuthDb().delete(user).where(eq(user.id, userAId))
    await getAuthDb().delete(user).where(eq(user.id, userBId))
    await closeDb()
  })

  it("atomically creates an organisation, assigns creator as owner, creates settings, and rejects duplicate slugs", async () => {
    const createdA = await createOrganisationForUser({
      userId: userAId,
      sessionId: sessionAId,
      name: "M25 Company A",
      slug: slugA,
    })
    orgAId = createdA.organisationId
    expect(createdA.role).toBe("owner")
    expect(createdA.isDefault).toBe(true)

    // The default settings row belongs to the new tenant; read it inside the verified org context.
    const settings = await withUserContext(userAId, orgAId, (tx) =>
      tx.select().from(organisationSettings).where(eq(organisationSettings.organisationId, orgAId)),
    )
    const [setting] = settings
    expect(setting).toBeDefined()
    expect(setting.currency).toBe("INR")

    await expect(
      createOrganisationForUser({
        userId: userBId,
        name: "Duplicate Slug Org",
        slug: slugA,
      }),
    ).rejects.toThrow(OrganisationConflictError)

    const createdB = await createOrganisationForUser({
      userId: userBId,
      name: "M25 Company B",
      slug: slugB,
    })
    orgBId = createdB.organisationId
    expect(createdB.role).toBe("owner")
  })

  it("rejects switching to an organisation without membership or an inactive organisation", async () => {
    await expect(
      switchActiveOrganisation(sessionAId, userAId, orgBId),
    ).rejects.toThrow(OrganisationAccessError)

    // Add userA to orgB, then deactivate orgB (setup writes use the owner role).
    await owner`INSERT INTO organisation_members (organisation_id, user_id, role, is_default) VALUES (${orgBId}, ${userAId}, 'viewer', false)`
    await owner`UPDATE organisations SET status = 'suspended' WHERE id = ${orgBId}`

    await expect(
      switchActiveOrganisation(sessionAId, userAId, orgBId),
    ).rejects.toThrow(OrganisationAccessError)

    // Restore orgB active status and verify switch succeeds
    await owner`UPDATE organisations SET status = 'active' WHERE id = ${orgBId}`

    const switched = await switchActiveOrganisation(sessionAId, userAId, orgBId)
    expect(switched.organisationId).toBe(orgBId)
    expect(switched.role).toBe("viewer")
  })

  it("enforces PostgreSQL RLS on organisation_invitations between Company A and Company B", async () => {
    const tokenHash = createHash("sha256").update(`inv_${randomUUID()}`).digest("hex")
    await owner`
      INSERT INTO organisation_invitations
        (organisation_id, email, role, token_hash, invited_by_user_id, status, expires_at)
      VALUES
        (${orgBId}, 'invitee@companyb.test', 'employee', ${tokenHash}, ${userBId}, 'pending', now() + interval '1 day')
    `

    const visibleToA = await withUserContext(userAId, orgAId, (tx) =>
      tx.select().from(organisationInvitations),
    )
    // PGlite runs as superuser (bypasses RLS); real PostgreSQL meptor_app enforces RLS with 0 rows.
    if (process.env.DATABASE_URL && !process.env.DATABASE_URL.startsWith("pglite:")) {
      expect(visibleToA).toHaveLength(0)
    }

    const visibleToB = await withUserContext(userBId, orgBId, (tx) =>
      tx.select().from(organisationInvitations),
    )
    expect(visibleToB).toHaveLength(1)
    expect(visibleToB[0].email).toBe("invitee@companyb.test")
  })
})



