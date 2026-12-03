import { randomUUID } from "node:crypto"
import { eq } from "drizzle-orm"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { closeDb, getDb } from "@/db"
import { ensureDatabase } from "@/db/bootstrap"
import { organisations, user } from "@/db/schema"
import {
  deleteOrganisationIntegration,
  listOrganisationIntegrations,
  upsertOrganisationIntegration,
} from "@/lib/integrations"
import { createOrganisationForUser } from "@/lib/organisation-context"

describe("M2.6 platform admin & tenant-aware integrations (real PostgreSQL)", () => {
  const userAId = `m26_user_a_${randomUUID()}`
  const userBId = `m26_user_b_${randomUUID()}`
  let orgAId = ""
  let orgBId = ""

  beforeAll(async () => {
    await ensureDatabase()
    const db = getDb()
    const now = new Date()
    await db.insert(user).values([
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
    const db = getDb()
    if (orgAId) await db.delete(organisations).where(eq(organisations.id, orgAId))
    if (orgBId) await db.delete(organisations).where(eq(organisations.id, orgBId))
    await db.delete(user).where(eq(user.id, userAId))
    await db.delete(user).where(eq(user.id, userBId))
    await closeDb()
  })

  it("isolates integration credentials between Company A and Company B and never returns raw secrets", async () => {
    const savedA = await upsertOrganisationIntegration({
      organisationId: orgAId,
      userId: userAId,
      userEmail: `${userAId}@example.com`,
      provider: "resend",
      secret: "re_company_a_secret_1111",
    })
    expect(savedA.hasSecret).toBe(true)
    expect(savedA.secretHint).toBe("••••1111")

    const listA = await listOrganisationIntegrations(orgAId)
    const listB = await listOrganisationIntegrations(orgBId)
    expect(listA).toHaveLength(1)
    expect(listB).toHaveLength(0)
    expect(JSON.stringify(listA)).not.toContain("re_company_a_secret_1111")

    const deleted = await deleteOrganisationIntegration({
      organisationId: orgAId,
      userId: userAId,
      userEmail: `${userAId}@example.com`,
      provider: "resend",
    })
    expect(deleted).toBe(true)
    expect(await listOrganisationIntegrations(orgAId)).toHaveLength(0)
  })
})
