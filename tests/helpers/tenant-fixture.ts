import type { Db } from "@/db"
import * as schema from "@/db/schema"

export const TEST_ORG_ID = "00000000-0000-0000-0000-000000000001"
export const TEST_ORG_NAME = "Meptor Test Organisation"
export const TEST_ORG_SLUG = "meptor-test"

/**
 * Ensures the deterministic Meptor test organisation exists and is active,
 * and optionally ensures membership for one or more users.
 */
export async function ensureTestOrganisation(
  db: Db,
  members: Array<{ userId: string; role?: string; isDefault?: boolean }> = [],
  org: { id?: string; name?: string; slug?: string } = {}
): Promise<string> {
  const id = org.id ?? TEST_ORG_ID
  const name = org.name ?? TEST_ORG_NAME
  const slug = org.slug ?? TEST_ORG_SLUG

  await db
    .insert(schema.organisations)
    .values({ id, name, slug, status: "active" })
    .onConflictDoNothing()

  for (const m of members) {
    await db
      .insert(schema.organisationMembers)
      .values({
        organisationId: id,
        userId: m.userId,
        role: m.role ?? "admin",
        isDefault: m.isDefault ?? true,
      })
      .onConflictDoNothing()
  }

  return id
}

/**
 * Ensures a user row and active organisation membership exist for a test user.
 */
export async function ensureTestUserWithOrg(
  db: Db,
  user: { id: string; name?: string; email?: string; role?: string },
  orgId: string = TEST_ORG_ID
): Promise<string> {
  await db
    .insert(schema.user)
    .values({
      id: user.id,
      name: user.name ?? user.id,
      email: user.email ?? `${user.id}@test.local`,
      emailVerified: true,
      role: user.role ?? "admin",
    })
    .onConflictDoNothing()

  await ensureTestOrganisation(db, [{ userId: user.id, role: user.role ?? "admin", isDefault: true }], { id: orgId })
  return orgId
}
