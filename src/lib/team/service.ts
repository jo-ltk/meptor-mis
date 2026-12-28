/**
 * Team service: organisation-scoped member and invitation operations. Every function runs inside a transaction that already carries
 * the verified identity (withOrganisationContext) and takes the organisation id from the verified membership, never from the client.
 * The organisation row is locked so two administrators acting at once cannot both pass the "last administrator" check.
 */
import { and, desc, eq, inArray, ne, sql } from "drizzle-orm"
import { PREVIEW_EMAIL_LIKE } from "@/lib/demo-roles"
import type { Tx } from "@/db"
import { featureSchemaStatus, type FeatureSchemaStatus } from "@/db/schema-requirements"
import { rowsOf } from "@/db/rows"
import { organisationInvitations, organisationMembers, user } from "@/db/schema"
import { INVITATION_TTL_MS, invitationDisplayStatus } from "@/lib/organisation-invitations"
import type { OrgRole } from "@/lib/organisation-roles"
import type { RuleViolation, TeamStatus } from "./rules"

export type MemberRow = { memberId: string; userId: string; name: string; email: string; role: string; active: boolean; joinedAt: string }
export type InvitationRow = { id: string; email: string; role: string; status: TeamStatus; expiresAt: string; createdAt: string }

type MemberQueryRow = {
  member_id: string
  user_id: string
  member_name: string
  member_email: string
  member_role: string
  is_banned: boolean | null
  joined_at: Date | string
}

/**
 * Members of one organisation. Normally via the 0053 SECURITY DEFINER function (it verifies the
 * signed actor is an owner/admin of this organisation). When the database is still behind 0053,
 * fall back to a direct org-scoped join of the pre-existing tables instead of crashing the page:
 * callers have already checked users:manage / org:members:view for this organisation, the query
 * is pinned to that organisation id, and RLS on organisation_members/"user" still applies to the
 * runtime role (so at worst it shows fewer rows, never another organisation's).
 */
async function listMembers(
  tx: Tx,
  organisationId: string,
  excludedEmailPattern: string | null,
  teamStatus?: FeatureSchemaStatus,
): Promise<MemberQueryRow[]> {
  // Team depends on 0053 only (never 0056). Both functions must exist with EXECUTE for the runtime
  // role; otherwise fall back to the direct join instead of raising 42883/42501 inside the transaction.
  if ((teamStatus ?? (await featureSchemaStatus(tx)).team) === "ready") {
    return rowsOf<MemberQueryRow>(
      await tx.execute(sql`SELECT * FROM public.app_list_organisation_members(${organisationId}::uuid, ${excludedEmailPattern})`),
    )
  }
  const rows = await tx
    .select({
      member_id: organisationMembers.id,
      user_id: organisationMembers.userId,
      member_name: user.name,
      member_email: user.email,
      member_role: organisationMembers.role,
      is_banned: user.banned,
      joined_at: organisationMembers.createdAt,
    })
    .from(organisationMembers)
    .innerJoin(user, eq(user.id, organisationMembers.userId))
    .where(
      excludedEmailPattern
        ? and(eq(organisationMembers.organisationId, organisationId), sql`${user.email} NOT LIKE ${excludedEmailPattern}`)
        : eq(organisationMembers.organisationId, organisationId),
    )
    .orderBy(user.name)
  return rows
}

export async function listTeam(
  tx: Tx,
  organisationId: string,
): Promise<{ members: MemberRow[]; invitations: InvitationRow[]; schemaMissing: boolean; schemaStatus: FeatureSchemaStatus }> {
  const schemaStatus = (await featureSchemaStatus(tx)).team
  const schemaMissing = schemaStatus !== "ready"
  const members = await listMembers(tx, organisationId, PREVIEW_EMAIL_LIKE, schemaStatus)
  const invitations = await tx
    .select({
      id: organisationInvitations.id,
      email: organisationInvitations.email,
      role: organisationInvitations.role,
      status: organisationInvitations.status,
      expiresAt: organisationInvitations.expiresAt,
      createdAt: organisationInvitations.createdAt,
    })
    .from(organisationInvitations)
    .where(
      and(
        eq(organisationInvitations.organisationId, organisationId),
        inArray(organisationInvitations.status, ["pending", "expired", "revoked"]),
      ),
    )
    .orderBy(desc(organisationInvitations.createdAt))
  return {
    members: members.map((m) => ({
      memberId: m.member_id,
      userId: m.user_id,
      name: m.member_name,
      email: m.member_email,
      role: m.member_role,
      active: !m.is_banned,
      joinedAt: (m.joined_at instanceof Date ? m.joined_at : new Date(m.joined_at)).toISOString(),
    })),
    invitations: invitations.map((i) => ({
      id: i.id,
      email: i.email,
      role: i.role,
      status: invitationDisplayStatus(i.status, i.expiresAt) as TeamStatus,
      expiresAt: (i.expiresAt instanceof Date ? i.expiresAt : new Date(i.expiresAt)).toISOString(),
      createdAt: (i.createdAt instanceof Date ? i.createdAt : new Date(i.createdAt)).toISOString(),
    })),
    schemaMissing,
    schemaStatus,
  }
}

export type Outcome<T> = ({ ok: true } & T) | ({ ok: false } & RuleViolation)

type MemberOperationRow = {
  ok: boolean
  status_code: number
  error: string | null
  member_id: string | null
  user_id: string | null
  member_role: string | null
  previous_role: string | null
  was_active: boolean | null
}

type MemberOperationResult =
  | { ok: true; userId: string; role: string; memberId: string; previousRole: string | null; wasActive: boolean }
  | { ok: false; status: RuleViolation["status"]; error: string }

async function runMemberOperation(
  tx: Tx,
  memberId: string,
  action: "change_role" | "remove" | "deactivate" | "activate",
  newRole: OrgRole | null = null,
): Promise<MemberOperationResult> {
  // Database behind 0053, or 0053 applied without EXECUTE grants for the runtime role: report a
  // friendly, accurate refusal instead of crashing on a missing/inaccessible function.
  const teamStatus = (await featureSchemaStatus(tx)).team
  if (teamStatus !== "ready") {
    return {
      ok: false,
      status: 409,
      error:
        teamStatus === "no_access"
          ? "The team database functions exist but this app's database role cannot run them, so team changes are paused. Tell an administrator to apply the runtime grants (docs/production/APPLY-0052-0055.sql), then try again."
          : "A database update is still pending, so team changes are paused. Tell an administrator to apply the pending migration, then try again.",
    }
  }
  const result = await tx.execute(
    sql`SELECT * FROM public.app_manage_organisation_member(${memberId}::uuid, ${action}::text, ${newRole}::text)`,
  )
  const [row] = rowsOf<MemberOperationRow>(result)
  if (!row) throw new Error("Team member operation returned no result.")
  if (!row.ok) {
    const status = row.status_code
    if ((status !== 400 && status !== 403 && status !== 409) || !row.error) {
      throw new Error("Team member operation returned an invalid failure.")
    }
    return { ok: false, status, error: row.error }
  }
  if (!row.member_id || !row.user_id || !row.member_role || typeof row.was_active !== "boolean") {
    throw new Error("Team member operation returned incomplete data.")
  }
  return {
    ok: true,
    userId: row.user_id,
    role: row.member_role,
    memberId: row.member_id,
    previousRole: row.previous_role,
    wasActive: row.was_active,
  }
}

export async function changeMemberRole(
  tx: Tx,
  memberId: string,
  newRole: OrgRole,
): Promise<Outcome<{ userId: string; previousRole: string; memberId: string }>> {
  const result = await runMemberOperation(tx, memberId, "change_role", newRole)
  if (!result.ok) return result
  if (!result.previousRole) throw new Error("Team member role change returned no previous role.")
  return { ok: true, userId: result.userId, previousRole: result.previousRole, memberId: result.memberId }
}

export async function removeMember(tx: Tx, organisationId: string, memberId: string): Promise<Outcome<{ userId: string; role: string; memberId: string }>> {
  const person = (await listMembers(tx, organisationId, null)).find((m) => m.member_id === memberId)
  const result = await runMemberOperation(tx, memberId, "remove")
  if (!result.ok) return result
  if (person) await revokeInvitationsFor(tx, organisationId, person.member_email)
  // Only the membership goes. The person's account and every record they created stay as history.
  return { ok: true, userId: result.userId, role: result.role, memberId: result.memberId }
}

/** Closes the open invitations of one address in this organisation: a link sent earlier must not bring a removed person back. */
export async function revokeInvitationsFor(tx: Tx, organisationId: string, email: string): Promise<void> {
  await tx
    .update(organisationInvitations)
    .set({ status: "revoked" })
    .where(
      and(
        eq(organisationInvitations.organisationId, organisationId),
        eq(organisationInvitations.status, "pending"),
        sql`lower(${organisationInvitations.email}) = lower(${email})`,
      ),
    )
}

/** Validates a deactivate/activate request; the caller performs the sign-in ban with the returned user id. */
export async function prepareActivation(
  tx: Tx,
  memberId: string,
  active: boolean,
): Promise<Outcome<{ userId: string; role: string; wasActive: boolean }>> {
  const result = await runMemberOperation(tx, memberId, active ? "activate" : "deactivate")
  if (!result.ok) return result
  return { ok: true, userId: result.userId, role: result.role, wasActive: result.wasActive }
}

/**
 * Re-issues an invitation: a new secret, a fresh seven-day window and status pending. Accepted and revoked invitations cannot be
 * resent (send a new invitation instead). The old link stops working because only the new token hash is stored.
 */
export async function reissueInvitation(
  tx: Tx,
  organisationId: string,
  invitationId: string,
  tokenHash: string,
  actorRole: string,
  now = new Date(),
): Promise<{ ok: true; email: string; role: string; expiresAt: Date } | { ok: false; status: 403 | 404 | 409; error: string }> {
  const [row] = await tx
    .select({
      id: organisationInvitations.id,
      email: organisationInvitations.email,
      role: organisationInvitations.role,
      status: organisationInvitations.status,
    })
    .from(organisationInvitations)
    .where(and(eq(organisationInvitations.id, invitationId), eq(organisationInvitations.organisationId, organisationId)))
    .limit(1)
  if (!row) return { ok: false, status: 404, error: "Invitation not found." }
  // The new link is shown to whoever resends it, so the rule for inviting an owner applies here too.
  if (row.role === "owner" && actorRole !== "owner")
    return { ok: false, status: 403, error: "Only an organisation owner can invite another owner." }
  if (row.status !== "pending" && row.status !== "expired")
    return { ok: false, status: 409, error: "Only a pending or expired invitation can be resent." }
  const members = (await listMembers(tx, organisationId, null)).filter((m) => m.member_email.toLowerCase() === row.email.toLowerCase())
  if (members.length > 0) return { ok: false, status: 409, error: "This person is already a member of the organisation." }
  const expiresAt = new Date(now.getTime() + INVITATION_TTL_MS)
  // A different, still-valid pending invitation for the same e-mail would violate the one-pending-per-email index.
  const [other] = await tx
    .select({ id: organisationInvitations.id })
    .from(organisationInvitations)
    .where(
      and(
        eq(organisationInvitations.organisationId, organisationId),
        sql`lower(${organisationInvitations.email}) = lower(${row.email})`,
        eq(organisationInvitations.status, "pending"),
        ne(organisationInvitations.id, row.id),
      ),
    )
    .limit(1)
  if (other) return { ok: false, status: 409, error: "An active invitation already exists for this email." }
  await tx
    .update(organisationInvitations)
    .set({ tokenHash, status: "pending", expiresAt })
    .where(and(eq(organisationInvitations.id, row.id), eq(organisationInvitations.organisationId, organisationId)))
  return { ok: true, email: row.email, role: row.role, expiresAt }
}
