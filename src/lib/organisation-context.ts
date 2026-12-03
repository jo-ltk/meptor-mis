import "server-only"
import { and, eq } from "drizzle-orm"
import { getDb, type Tx } from "@/db"
import { withUserContext } from "@/db/rls"
import { organisationMembers, organisations, session } from "@/db/schema"

export class OrganisationAccessError extends Error {
  constructor(message = "You do not have access to this organisation.") {
    super(message)
    this.name = "OrganisationAccessError"
  }
}

export type ValidatedMembership = {
  organisationId: string
  slug: string
  name: string
  role: string
  isDefault: boolean
}

/**
 * Validates that `userId` has a membership in `organisationId` and that the
 * organisation is currently active. Throws `OrganisationAccessError` otherwise.
 */
export async function validateOrganisationMembership(
  userId: string,
  organisationId: string,
): Promise<ValidatedMembership> {
  if (!userId?.trim() || !organisationId?.trim()) {
    throw new OrganisationAccessError("A valid user and organisation are required.")
  }

  const rows = await getDb()
    .select({
      organisationId: organisations.id,
      slug: organisations.slug,
      name: organisations.name,
      status: organisations.status,
      role: organisationMembers.role,
      isDefault: organisationMembers.isDefault,
    })
    .from(organisationMembers)
    .innerJoin(organisations, eq(organisations.id, organisationMembers.organisationId))
    .where(
      and(
        eq(organisationMembers.userId, userId),
        eq(organisationMembers.organisationId, organisationId),
      ),
    )
    .limit(1)

  const match = rows[0]
  if (!match || match.status !== "active") {
    throw new OrganisationAccessError()
  }

  return {
    organisationId: match.organisationId,
    slug: match.slug,
    name: match.name,
    role: match.role,
    isDefault: match.isDefault,
  }
}

/**
 * Resolves the active organisation for a user:
 * 1. If `sessionActiveOrgId` is provided and valid, returns it.
 * 2. Otherwise falls back to the user's default active membership (or first active membership).
 * Returns `null` if the user has no active organisation memberships.
 */
export async function resolveActiveOrganisation(
  userId: string,
  sessionActiveOrgId?: string | null,
): Promise<ValidatedMembership | null> {
  if (!userId?.trim()) return null

  if (sessionActiveOrgId) {
    try {
      return await validateOrganisationMembership(userId, sessionActiveOrgId)
    } catch {
      // Fall through to default membership if the stored org is no longer valid/active.
    }
  }

  const rows = await getDb()
    .select({
      organisationId: organisations.id,
      slug: organisations.slug,
      name: organisations.name,
      status: organisations.status,
      role: organisationMembers.role,
      isDefault: organisationMembers.isDefault,
    })
    .from(organisationMembers)
    .innerJoin(organisations, eq(organisations.id, organisationMembers.organisationId))
    .where(and(eq(organisationMembers.userId, userId), eq(organisations.status, "active")))

  if (rows.length === 0) return null
  const preferred = rows.find((r) => r.isDefault) ?? rows[0]
  return {
    organisationId: preferred.organisationId,
    slug: preferred.slug,
    name: preferred.name,
    role: preferred.role,
    isDefault: preferred.isDefault,
  }
}

/**
 * Securely switches the active organisation on a server-side session after
 * validating membership in `organisation_members`. Never trusts client-supplied
 * organisation IDs without database verification.
 */
export async function switchActiveOrganisation(
  sessionId: string,
  userId: string,
  targetOrganisationId: string,
): Promise<ValidatedMembership> {
  if (!sessionId?.trim()) {
    throw new OrganisationAccessError("A valid session is required.")
  }
  const membership = await validateOrganisationMembership(userId, targetOrganisationId)
  await getDb()
    .update(session)
    .set({ activeOrganisationId: membership.organisationId, updatedAt: new Date() })
    .where(and(eq(session.id, sessionId), eq(session.userId, userId)))
  return membership
}

/**
 * Validates `userId` membership in `organisationId` and then executes `fn`
 * inside `withUserContext(userId, organisationId, fn)` so the signed
 * `app.identity_token` carries the verified `org_id` claim.
 */
export async function withOrganisationContext<T>(
  userId: string,
  organisationId: string,
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  await validateOrganisationMembership(userId, organisationId)
  return withUserContext(userId, organisationId, fn)
}
