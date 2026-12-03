import { createHash, randomUUID } from "node:crypto"
import { eq } from "drizzle-orm"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { closeDb, getDb } from "@/db"
import { ensureDatabase } from "@/db/bootstrap"
import { withUserContext } from "@/db/rls"
import {
  organisationInvitations,
  organisationMembers,
  organisations,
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

  beforeAll(async () => {
    await ensureDatabase()
    const db = getDb()
    const now = new Date()
    await db.insert(user).values([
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
    await db.insert(session).values({
      id: sessionAId,
      userId: userAId,
      token: `tok_${sessionAId}`,
      expiresAt: new Date(Date.now() + 86_400_000),
      createdAt: now,
      updatedAt: now,
    })
  })

  afterAll(async () => {
    const db = getDb()
    if (orgAId) await db.delete(organisations).where(eq(organisations.id, orgAId))
    if (orgBId) await db.delete(organisations).where(eq(organisations.id, orgBId))
    await db.delete(user).where(eq(user.id, userAId))
    await db.delete(user).where(eq(user.id, userBId))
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

    const [settings] = await getDb()
      .select()
      .from(organisationSettings)
      .where(eq(organisationSettings.organisationId, orgAId))
    expect(settings).toBeDefined()
    expect(settings.currency).toBe("INR")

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

    // Add userA to orgB, then deactivate orgB
    await getDb().insert(organisationMembers).values({
      organisationId: orgBId,
      userId: userAId,
      role: "viewer",
      isDefault: false,
    })
    await getDb()
      .update(organisations)
      .set({ status: "suspended" })
      .where(eq(organisations.id, orgBId))

    await expect(
      switchActiveOrganisation(sessionAId, userAId, orgBId),
    ).rejects.toThrow(OrganisationAccessError)

    // Restore orgB active status and verify switch succeeds
    await getDb()
      .update(organisations)
      .set({ status: "active" })
      .where(eq(organisations.id, orgBId))

    const switched = await switchActiveOrganisation(sessionAId, userAId, orgBId)
    expect(switched.organisationId).toBe(orgBId)
    expect(switched.role).toBe("viewer")
  })

  it("enforces PostgreSQL RLS on organisation_invitations between Company A and Company B", async () => {
    const tokenHash = createHash("sha256").update(`inv_${randomUUID()}`).digest("hex")
    await getDb().insert(organisationInvitations).values({
      organisationId: orgBId,
      email: "invitee@companyb.test",
      role: "employee",
      tokenHash,
      invitedByUserId: userBId,
      status: "pending",
      expiresAt: new Date(Date.now() + 86_400_000),
    })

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
