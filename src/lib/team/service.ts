/**
 * Team service: organisation-scoped member and invitation operations. Every function runs inside a transaction that already carries
 * the verified identity (withOrganisationContext) and takes the organisation id from the verified membership, never from the client.
 * The organisation row is locked so two administrators acting at once cannot both pass the "last administrator" check.
 */
import { and, desc, eq, inArray, ne, sql } from "drizzle-orm"
import { PREVIEW_EMAIL_LIKE } from "@/lib/demo-roles"
import type { Tx } from "@/db"
import { executeRows } from "@/db/schema-requirements"
import { organisationInvitations } from "@/db/schema"
import { INVITATION_TTL_MS, invitationDisplayStatus, type OrgRole } from "@/lib/organisation-invitations"
import type { RuleViolation, TeamStatus } from "./rules"

export type MemberRow = { memberId: string; userId: string; name: string; email: string; role: string; active: boolean; joinedAt: string }
export type InvitationRow = { id: string; email: string; role: string; status: TeamStatus; expiresAt: string; createdAt: string }

export async function listTeam(tx: Tx, organisationId: string): Promise<{ members: MemberRow[]; invitations: InvitationRow[] }> {
  const memberResult = await tx.execute(
    sql`SELECT * FROM public.app_list_organisation_members(${organisationId}::uuid, ${PREVIEW_EMAIL_LIKE})`,
  )
  const members = executeRows<{
    member_id: string
    user_id: string
    member_name: string
    member_email: string
    member_role: string
    is_banned: boolean
    joined_at: Date | string
  }>(memberResult)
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
  const result = await tx.execute(
    sql`SELECT * FROM public.app_manage_organisation_member(${memberId}::uuid, ${action}::text, ${newRole}::text)`,
  )
  const [row] = executeRows<MemberOperationRow>(result)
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

export async function removeMember(tx: Tx, memberId: string): Promise<Outcome<{ userId: string; role: string; memberId: string }>> {
  const result = await runMemberOperation(tx, memberId, "remove")
  if (!result.ok) return result
  // Only the membership goes. The person's account and every record they created stay as history.
  return { ok: true, userId: result.userId, role: result.role, memberId: result.memberId }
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
  now = new Date(),
): Promise<{ ok: true; email: string; role: string; expiresAt: Date } | { ok: false; status: 404 | 409; error: string }> {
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
  if (row.status !== "pending" && row.status !== "expired")
    return { ok: false, status: 409, error: "Only a pending or expired invitation can be resent." }
  const members = executeRows<{ member_email: string }>(
    await tx.execute(sql`
    SELECT member_email
      FROM public.app_list_organisation_members(${organisationId}::uuid, NULL)
     WHERE lower(member_email) = lower(${row.email})
     LIMIT 1
  `),
  )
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
