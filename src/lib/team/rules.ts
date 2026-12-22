/**
 * Team management rules (pure, no database): who may assign which organisation role, and which role changes, removals and
 * deactivations are refused so an organisation can never lose its last owner/administrator. The database function
 * `app_manage_organisation_member` enforces these rules; the UI uses the helpers to hide invalid choices.
 */
import { ORG_ROLES, type OrgRole } from "@/lib/organisation-invitations"

/** Owner and administrator can manage the team; at least one of them must always remain. */
export const PRIVILEGED_ORG_ROLES: readonly OrgRole[] = ["owner", "admin"]

export function isPrivilegedOrgRole(role: string): boolean {
  return (PRIVILEGED_ORG_ROLES as readonly string[]).includes(role)
}

/** Roles `actorRole` may hand out. Nobody can assign a role above their own: only an owner can create another owner. */
export function assignableOrgRoles(actorRole: string): OrgRole[] {
  if (actorRole === "owner") return [...ORG_ROLES]
  if (actorRole === "admin") return ORG_ROLES.filter((r) => r !== "owner")
  return []
}

export type MemberFacts = {
  actorRole: string
  actorUserId: string
  targetUserId: string
  targetRole: string
  /** Members with the owner role / owner-or-admin role, counted in the same transaction (the organisation row is locked). */
  ownerCount: number
  privilegedCount: number
}

export type RuleViolation = { status: 400 | 403 | 409; error: string }

export function checkRoleChange(f: MemberFacts, newRole: OrgRole): RuleViolation | null {
  if (f.actorUserId === f.targetUserId) return { status: 403, error: "You cannot change your own role. Ask another administrator." }
  if (!assignableOrgRoles(f.actorRole).includes(newRole)) return { status: 403, error: "You cannot assign a role higher than your own." }
  if (f.targetRole === "owner" && f.actorRole !== "owner")
    return { status: 403, error: "Only an organisation owner can modify another owner." }
  if (f.targetRole === newRole) return { status: 400, error: "This member already has that role." }
  if (f.targetRole === "owner" && f.ownerCount <= 1) return { status: 400, error: "Cannot demote the last organisation owner." }
  if (isPrivilegedOrgRole(f.targetRole) && !isPrivilegedOrgRole(newRole) && f.privilegedCount <= 1)
    return { status: 400, error: "Cannot remove the last administrator." }
  return null
}

/**
 * Why "Change role" and "Deactivate" are unavailable for a member, or null when they are. For the actions menu, which shows them
 * disabled with this reason: when they were simply left out, nobody could tell whether it was a rule or a fault. The database applies the
 * same rules, plus the ones that need counts (last owner, last administrator).
 */
export function memberActionBlocks(f: { actorRole: string; isMe: boolean; targetRole: string }): { role: string | null; deactivate: string | null } {
  if (f.isMe)
    return {
      role: "You cannot change your own role. Ask another administrator.",
      deactivate: f.targetRole === "owner" ? "The owner cannot be deactivated." : "You cannot deactivate your own account.",
    }
  if (f.targetRole === "owner" && f.actorRole !== "owner")
    return { role: "Only an organisation owner can modify another owner.", deactivate: "Only an organisation owner can deactivate another owner." }
  return { role: null, deactivate: null }
}

export function checkRemoval(f: MemberFacts): RuleViolation | null {
  if (f.actorUserId === f.targetUserId) return { status: 403, error: "You cannot remove yourself. Ask another administrator." }
  if (f.targetRole === "owner" && f.actorRole !== "owner")
    return { status: 403, error: "Only an organisation owner can remove another owner." }
  if (f.targetRole === "owner" && f.ownerCount <= 1) return { status: 400, error: "Cannot remove the last organisation owner." }
  if (isPrivilegedOrgRole(f.targetRole) && f.privilegedCount <= 1) return { status: 400, error: "Cannot remove the last administrator." }
  return null
}

/** Deactivation is a platform-wide sign-in ban, so it is only allowed for a person who belongs to no other organisation. */
export function checkDeactivation(f: MemberFacts & { activePrivilegedCount: number; organisationCount: number }): RuleViolation | null {
  if (f.actorUserId === f.targetUserId) return { status: 403, error: "You cannot deactivate your own account." }
  if (f.targetRole === "owner" && f.actorRole !== "owner")
    return { status: 403, error: "Only an organisation owner can deactivate another owner." }
  if (f.organisationCount > 1)
    return {
      status: 409,
      error:
        "This person also belongs to another organisation, so their sign-in cannot be switched off here. Remove them from this organisation instead.",
    }
  if (isPrivilegedOrgRole(f.targetRole) && f.activePrivilegedCount <= 1)
    return { status: 400, error: "At least one active administrator is required." }
  return null
}

export type TeamStatus = "active" | "deactivated" | "pending" | "expired" | "revoked" | "accepted"
export const TEAM_STATUS_LABEL: Record<TeamStatus, string> = {
  active: "Active",
  deactivated: "Deactivated",
  pending: "Invited",
  expired: "Invitation expired",
  revoked: "Invitation revoked",
  accepted: "Accepted",
}

/**
 * Heuristic used only to label accounts in the team list so an administrator can spot QA/test sign-ins and remove them.
 * Reserved test domains (RFC 2606/6761) and obvious qa/test local parts. Never used for permissions or to change data.
 */
export function isLikelyTestAccount(email: string): boolean {
  const e = email.trim().toLowerCase()
  const at = e.lastIndexOf("@")
  if (at < 1) return false
  const local = e.slice(0, at)
  const domain = e.slice(at + 1)
  if (/(^|\.)(example\.(com|org|net)|test|invalid|localhost|mailinator\.com)$/.test(domain)) return true
  return /^(qa|test|tester|e2e|dummy)([._+-]?\d*|[._+-].*)$/.test(local) || /\+(test|qa|e2e)\d*$/.test(local)
}
