/**
 * Organisation-scoped Role-Based Access Control (RBAC).
 *
 * Roles are evaluated per-organisation from `organisation_members.role`,
 * never from global `user.role` or client-supplied values.
 */
import "server-only"
import { redirect } from "next/navigation"
import { resolveActiveOrganisation, type ValidatedMembership } from "@/lib/organisation-context"
import { isOrgRole, type OrgRole } from "@/lib/organisation-invitations"
import { PERMISSIONS } from "@/lib/permissions"
import { getCurrentUser, getRequestUser, PermissionError, SessionEndedError, type CurrentUser } from "@/lib/session"

export { ORG_ROLES, ORG_ROLE_LABEL, isOrgRole, type OrgRole } from "@/lib/organisation-invitations"

export const ORG_PERMISSIONS = [
  ...PERMISSIONS,
  "org:view",
  "org:settings:manage",
  "org:members:view",
  "org:members:manage",
  "org:invitations:manage",
  "org:delete",
] as const
export type OrgPermission = (typeof ORG_PERMISSIONS)[number]

const ORG_GRANTS: Record<OrgRole, readonly OrgPermission[]> = {
  owner: ORG_PERMISSIONS,
  admin: [
    ...PERMISSIONS,
    "org:view",
    "org:settings:manage",
    "org:members:view",
    "org:members:manage",
    "org:invitations:manage",
  ],
  manager: [
    "org:view",
    "org:members:view",
    "reports:view",
    "reports:export",
    "imports:manage",
    "targets:manage",
    "mappings:manage",
    "bd:view",
    "bd:manage",
    "bd:assigned:write",
    "bd:finance",
  ],
  employee: ["org:view", "bd:view", "bd:assigned:write"],
  viewer: ["org:view", "reports:view", "reports:export", "bd:view"],
}

export function canOrg(role: string | null | undefined, permission: OrgPermission): boolean {
  return isOrgRole(role) && ORG_GRANTS[role].includes(permission)
}

export type OrganisationAuthContext = {
  user: CurrentUser
  membership: ValidatedMembership
}

/**
 * Server-side permission check scoped to the user's active organisation.
 * Throws `SessionEndedError` (401) if unauthenticated, or `PermissionError` (403)
 * if the user has no active organisation or lacks `permission` in that organisation.
 */
export async function requireOrganisationPermission(
  permission: OrgPermission,
): Promise<OrganisationAuthContext> {
  const user = getRequestUser() ?? (await getCurrentUser())
  if (!user) throw new SessionEndedError()

  const membership = await resolveActiveOrganisation(user.id, user.activeOrganisationId)
  if (!membership) {
    throw new PermissionError("You do not belong to an active organisation.")
  }
  if (!canOrg(membership.role, permission)) {
    throw new PermissionError("You do not have permission to perform this action in this organisation.")
  }
  return { user, membership }
}

/**
 * Page-level guard scoped to the user's active organisation.
 * Redirects to `/login` if unauthenticated, `/dashboard/onboarding` if the user has no
 * active organisation, or `/dashboard?denied=1` if lacking permission.
 */
export async function requireOrganisationPage(
  permission: OrgPermission = "org:view",
): Promise<OrganisationAuthContext> {
  const user = await getCurrentUser()
  if (!user) redirect("/login")

  const membership = await resolveActiveOrganisation(user.id, user.activeOrganisationId)
  if (!membership) redirect("/dashboard/onboarding")

  if (!canOrg(membership.role, permission)) {
    redirect(canOrg(membership.role, "reports:view") ? "/dashboard?denied=1" : "/dashboard/business-development?denied=1")
  }
  return { user, membership }
}
