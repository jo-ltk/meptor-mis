import "server-only"
import { and, eq, sql } from "drizzle-orm"
import { getDb, type Tx } from "@/db"
import { withUserContext } from "@/db/rls"
import { organisationMembers, organisations, organisationSettings, session } from "@/db/schema"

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

/**
 * Lists all active organisations the user belongs to, ordered by default first then name.
 */
export async function listUserOrganisations(userId: string): Promise<ValidatedMembership[]> {
  if (!userId?.trim()) return []
  const rows = await withUserContext(userId, (tx) =>
    tx
      .select({
        organisationId: organisations.id,
        slug: organisations.slug,
        name: organisations.name,
        role: organisationMembers.role,
        isDefault: organisationMembers.isDefault,
      })
      .from(organisationMembers)
      .innerJoin(organisations, eq(organisationMembers.organisationId, organisations.id))
      .where(and(eq(organisationMembers.userId, userId), eq(organisations.status, "active"))),
  )

  return rows.sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name))
}

export class OrganisationConflictError extends Error {
  constructor(message = "An organisation with this slug already exists.") {
    super(message)
    this.name = "OrganisationConflictError"
  }
}

export function normalizeOrganisationSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
}

/**
 * Atomically creates a new organisation, assigns `userId` as `owner`,
 * creates default `organisation_settings`, and optionally activates it on `sessionId`.
 */
export async function createOrganisationForUser(input: {
  userId: string
  sessionId?: string | null
  name: string
  slug?: string
}): Promise<ValidatedMembership> {
  const name = input.name.trim()
  if (name.length < 2 || name.length > 100) {
    throw new Error("Organisation name must be between 2 and 100 characters.")
  }

  const slug = normalizeOrganisationSlug(input.slug?.trim() || name)
  if (!/^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/.test(slug) || slug.length < 2) {
    throw new Error("Organisation slug must be 2-60 lowercase letters, numbers, or hyphens.")
  }

  return getDb().transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: organisations.id })
      .from(organisations)
      .where(eq(organisations.slug, slug))
      .limit(1)

    if (existing) {
      throw new OrganisationConflictError()
    }

    const existingMemberships = await tx
      .select({ id: organisationMembers.id })
      .from(organisationMembers)
      .where(eq(organisationMembers.userId, input.userId))
      .limit(1)

    const isDefault = existingMemberships.length === 0

    const [org] = await tx
      .insert(organisations)
      .values({
        name,
        slug,
        status: "active",
        plan: "free",
      })
      .returning({ id: organisations.id, name: organisations.name, slug: organisations.slug })

    await tx.insert(organisationMembers).values({
      organisationId: org.id,
      userId: input.userId,
      role: "owner",
      isDefault,
    })

    await tx.insert(organisationSettings).values({
      organisationId: org.id,
      currency: "INR",
      fiscalYearStart: 4,
      dataMode: "live",
      aiEnabled: true,
    })

    if (input.sessionId) {
      await tx
        .update(session)
        .set({ activeOrganisationId: org.id, updatedAt: new Date() })
        .where(and(eq(session.id, input.sessionId), eq(session.userId, input.userId)))
    }

    return {
      organisationId: org.id,
      slug: org.slug,
      name: org.name,
      role: "owner",
      isDefault,
    }
  })
}
