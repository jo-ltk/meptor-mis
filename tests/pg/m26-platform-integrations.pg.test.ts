import { randomUUID } from "node:crypto"
import { eq } from "drizzle-orm"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { closeDb, getAuthDb } from "@/db"
import { ensureDatabase } from "@/db/bootstrap"
import { ownerClient, ensureVerified } from "./env"
import { user } from "@/db/schema"
import {
  deleteOrganisationIntegration,
  listOrganisationIntegrations,
  upsertOrganisationIntegration,
} from "@/lib/integrations"
import { createOrganisationForUser, withOrganisationContext } from "@/lib/organisation-context"

describe("M2.6 platform admin & tenant-aware integrations (real PostgreSQL)", () => {
  const userAId = `m26_user_a_${randomUUID()}`
  const userBId = `m26_user_b_${randomUUID()}`
  let orgAId = ""
  let orgBId = ""
  let owner: ReturnType<typeof ownerClient>

  beforeAll(async () => {
    await ensureDatabase()
    await ensureVerified()
    // The auth-owned user rows are seeded through the auth role.
    const auth = getAuthDb()
    const now = new Date()
    await auth.insert(user).values([
      {
        id: userAId,
        name: "M26 User A",
        email: `${userAId}@example.com`,
        emailVerified: true,
        role: "viewer",
        createdAt: now,
        updatedAt: now,
      },
      {
        id: userBId,
        name: "M26 User B",
        email: `${userBId}@example.com`,
        emailVerified: true,
        role: "viewer",
        createdAt: now,
        updatedAt: now,
      },
    ])
    owner = ownerClient(1)
    // Register the signed identity key used by withUserContext for RLS scoping.
    const hexKey = process.env.DATABASE_IDENTITY_HMAC_KEY
    if (!hexKey) throw new Error("DATABASE_IDENTITY_HMAC_KEY is required for PostgreSQL tests.")
    await owner`INSERT INTO identity_verification_keys (key_id, secret) VALUES ('v1', ${Buffer.from(hexKey, "hex")}) ON CONFLICT (key_id) DO UPDATE SET secret = excluded.secret`
    const orgA = await createOrganisationForUser({
      userId: userAId,
      name: "M26 Company A",
      slug: `m26-a-${randomUUID().slice(0, 8)}`,
    })
    const orgB = await createOrganisationForUser({
      userId: userBId,
      name: "M26 Company B",
      slug: `m26-b-${randomUUID().slice(0, 8)}`,
    })
    orgAId = orgA.organisationId
    orgBId = orgB.organisationId
  })

  afterAll(async () => {
    // Cleanup uses the owner role: tenant tables are not writable by the runtime role.
    if (orgAId) await owner`DELETE FROM organisations WHERE id = ${orgAId}`
    if (orgBId) await owner`DELETE FROM organisations WHERE id = ${orgBId}`
    await getAuthDb().delete(user).where(eq(user.id, userAId))
    await getAuthDb().delete(user).where(eq(user.id, userBId))
    await closeDb()
  })

  it("isolates integration credentials between Company A and Company B and never returns raw secrets", async () => {
    // Tenant-owned integration rows are RLS-protected: every call runs inside the verified org context.
    const savedA = await withOrganisationContext(userAId, orgAId, () =>
      upsertOrganisationIntegration({
        organisationId: orgAId,
        userId: userAId,
        userEmail: `${userAId}@example.com`,
        provider: "resend",
        secret: "re_company_a_secret_1111",
      }),
    )
    expect(savedA.hasSecret).toBe(true)
    expect(savedA.secretHint).toBe("••••1111")

    const listA = await withOrganisationContext(userAId, orgAId, () => listOrganisationIntegrations(orgAId))
    const listB = await withOrganisationContext(userBId, orgBId, () => listOrganisationIntegrations(orgBId))
    expect(listA).toHaveLength(1)
    expect(listB).toHaveLength(0)
    expect(JSON.stringify(listA)).not.toContain("re_company_a_secret_1111")

    const deleted = await withOrganisationContext(userAId, orgAId, () =>
      deleteOrganisationIntegration({
        organisationId: orgAId,
        userId: userAId,
        userEmail: `${userAId}@example.com`,
        provider: "resend",
      }),
    )
    expect(deleted).toBe(true)
    expect(await withOrganisationContext(userAId, orgAId, () => listOrganisationIntegrations(orgAId))).toHaveLength(0)
  })
})
