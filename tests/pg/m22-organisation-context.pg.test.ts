import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { jwtVerify } from "jose"
import { sql } from "drizzle-orm"
import { ownerClient, ownerUrl } from "./env"

let getCurrentOrgId: typeof import("@/db/rls").getCurrentOrgId
let resolveIdentityKey: typeof import("@/db/rls").resolveIdentityKey
let withUserContext: typeof import("@/db/rls").withUserContext
let OrganisationAccessError: typeof import("@/lib/organisation-context").OrganisationAccessError
let resolveActiveOrganisation: typeof import("@/lib/organisation-context").resolveActiveOrganisation
let switchActiveOrganisation: typeof import("@/lib/organisation-context").switchActiveOrganisation
let validateOrganisationMembership: typeof import("@/lib/organisation-context").validateOrganisationMembership
let withOrganisationContext: typeof import("@/lib/organisation-context").withOrganisationContext

describe("M2.2 authentication & active organisation context (real PostgreSQL)", () => {
  const owner = ownerClient(1)
  const userA = "m22-user-a"
  const userB = "m22-user-b"
  const sessionA = "m22-session-a"
  let org1Id: string
  let org2Id: string
  let suspendedOrgId: string

  beforeAll(async () => {
    process.env.DATABASE_URL = ownerUrl
    process.env.DATABASE_IDENTITY_HMAC_KEY ??= "79c6625a68e0230944f4e2d95eed936a7579091d66ee67cb66923e398baf09c1"
    const rls = await import("@/db/rls")
    getCurrentOrgId = rls.getCurrentOrgId
    resolveIdentityKey = rls.resolveIdentityKey
    withUserContext = rls.withUserContext

    const orgCtx = await import("@/lib/organisation-context")
    OrganisationAccessError = orgCtx.OrganisationAccessError
    resolveActiveOrganisation = orgCtx.resolveActiveOrganisation
    switchActiveOrganisation = orgCtx.switchActiveOrganisation
    validateOrganisationMembership = orgCtx.validateOrganisationMembership
    withOrganisationContext = orgCtx.withOrganisationContext

    await owner`
      INSERT INTO "user" (id, name, email, role)
      VALUES
        (${userA}, 'M2.2 User A', 'm22-a@example.com', 'admin'),
        (${userB}, 'M2.2 User B', 'm22-b@example.com', 'viewer')
      ON CONFLICT (id) DO NOTHING
    `
    await owner`
      INSERT INTO session (id, user_id, token, expires_at)
      VALUES (${sessionA}, ${userA}, 'm22-token-a', now() + interval '1 day')
      ON CONFLICT (id) DO NOTHING
    `
    const [o1] = await owner`
      INSERT INTO organisations (name, slug, status)
      VALUES ('M2.2 Org One', 'm22-org-one', 'active')
      RETURNING id
    `
    const [o2] = await owner`
      INSERT INTO organisations (name, slug, status)
      VALUES ('M2.2 Org Two', 'm22-org-two', 'active')
      RETURNING id
    `
    const [o3] = await owner`
      INSERT INTO organisations (name, slug, status)
      VALUES ('M2.2 Suspended Org', 'm22-org-suspended', 'suspended')
      RETURNING id
    `
    org1Id = o1.id
    org2Id = o2.id
    suspendedOrgId = o3.id

    await owner`
      INSERT INTO organisation_members (organisation_id, user_id, role, is_default)
      VALUES
        (${org1Id}, ${userA}, 'admin', true),
        (${org2Id}, ${userA}, 'manager', false),
        (${suspendedOrgId}, ${userA}, 'admin', false),
        (${org2Id}, ${userB}, 'viewer', true)
    `
  })

  afterAll(async () => {
    await owner`DELETE FROM session WHERE id = ${sessionA}`
    await owner`DELETE FROM organisations WHERE id IN (${org1Id}, ${org2Id}, ${suspendedOrgId})`
    await owner`DELETE FROM "user" WHERE id IN (${userA}, ${userB})`
    await owner.end({ timeout: 5 })
  })

  it("validates active membership and rejects missing, suspended, or nonexistent organisations", async () => {
    const valid = await validateOrganisationMembership(userA, org1Id)
    expect(valid.organisationId).toBe(org1Id)
    expect(valid.role).toBe("admin")

    await expect(validateOrganisationMembership(userB, org1Id)).rejects.toBeInstanceOf(OrganisationAccessError)
    await expect(validateOrganisationMembership(userA, suspendedOrgId)).rejects.toBeInstanceOf(OrganisationAccessError)
    await expect(
      validateOrganisationMembership(userA, "00000000-0000-0000-0000-000000000000"),
    ).rejects.toBeInstanceOf(OrganisationAccessError)
  })

  it("resolves active organisation from session or default membership, and returns null for users without memberships", async () => {
    const resolvedDefault = await resolveActiveOrganisation(userA, null)
    expect(resolvedDefault?.organisationId).toBe(org1Id)

    const resolvedSession = await resolveActiveOrganisation(userA, org2Id)
    expect(resolvedSession?.organisationId).toBe(org2Id)

    const resolvedInvalidSession = await resolveActiveOrganisation(userA, suspendedOrgId)
    expect(resolvedInvalidSession?.organisationId).toBe(org1Id)

    const noOrg = await resolveActiveOrganisation("nonexistent-user", null)
    expect(noOrg).toBeNull()
  })

  it("switches active organisation on session only after validating membership", async () => {
    const switched = await switchActiveOrganisation(sessionA, userA, org2Id)
    expect(switched.organisationId).toBe(org2Id)

    const [row] = await owner`SELECT active_organisation_id FROM session WHERE id = ${sessionA}`
    expect(row.active_organisation_id).toBe(org2Id)

    await expect(switchActiveOrganisation(sessionA, userA, suspendedOrgId)).rejects.toBeInstanceOf(
      OrganisationAccessError,
    )
    const [unchanged] = await owner`SELECT active_organisation_id FROM session WHERE id = ${sessionA}`
    expect(unchanged.active_organisation_id).toBe(org2Id)
  })

  it("signs org_id into app.identity_token transaction-locally and cleans up after transaction", async () => {
    expect(getCurrentOrgId()).toBeNull()

    await withOrganisationContext(userA, org1Id, async (tx) => {
      expect(getCurrentOrgId()).toBe(org1Id)
      const res = await tx.execute(sql`select current_setting('app.identity_token', true) as token`)
      const token = (res as unknown as { token: string }[])[0]?.token
      expect(typeof token).toBe("string")

      const key = new Uint8Array(Buffer.from(resolveIdentityKey(), "hex"))
      const { payload } = await jwtVerify(token, key, { issuer: "meptor-mis", audience: "meptor-mis-db" })
      expect(payload.sub).toBe(userA)
      expect(payload.org_id).toBe(org1Id)

      await expect(
        withUserContext(userA, org2Id, async () => "conflict"),
      ).rejects.toThrow("Database organisation context conflict.")
    })

    expect(getCurrentOrgId()).toBeNull()
  })
})
