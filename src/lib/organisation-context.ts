import "server-only"
import { and, eq, sql } from "drizzle-orm"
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
async function queryUserOrg(userId: string, orgId: string | null): Promise<ValidatedMembership | null> {
  const res = await getDb().execute(
    sql`SELECT organisation_id, slug, name, role, is_default FROM public.app_resolve_user_org(${userId}, ${orgId}::uuid)`,
  )
  type OrgRow = {
    organisation_id: string
    slug: string
    name: string
    role: string
    is_default: boolean
  }
  const rows = Array.isArray(res) ? (res as unknown as OrgRow[]) : ((res as unknown as { rows?: OrgRow[] }).rows ?? [])
  const row = rows[0]
  if (!row) return null
  return {
    organisationId: row.organisation_id,
    slug: row.slug,
    name: row.name,
    role: row.role,
    isDefault: row.is_default,
  }
}

export async function validateOrganisationMembership(
  userId: string,
  organisationId: string,
): Promise<ValidatedMembership> {
  if (!userId?.trim() || !organisationId?.trim()) {
    throw new OrganisationAccessError("A valid user and organisation are required.")
  }

  const match = await queryUserOrg(userId, organisationId)
  if (!match) {
    throw new OrganisationAccessError()
  }
  return match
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

  return queryUserOrg(userId, null)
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

/**
 * Resolves the user's active organisation from `sessionActiveOrgId` (or their
 * default active membership in `organisation_members`) and executes `fn` inside
 * `withUserContext(userId, resolvedOrgId, fn)`. Fails closed if the user has
 * no active organisation membership.
 */
export async function withActiveOrganisationContext<T>(
  userId: string,
  sessionActiveOrgId: string | null | undefined,
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  const membership = await resolveActiveOrganisation(userId, sessionActiveOrgId)
  if (!membership) {
    throw new OrganisationAccessError("No active organisation membership found for this user.")
  }
  return withUserContext(userId, membership.organisationId, fn)
}
