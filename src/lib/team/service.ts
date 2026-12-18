/**
 * Team service: organisation-scoped member and invitation operations. Every function runs inside a transaction that already carries
 * the verified identity (withOrganisationContext) and takes the organisation id from the verified membership, never from the client.
 * The organisation row is locked so two administrators acting at once cannot both pass the "last administrator" check.
 */
import { and, asc, desc, eq, inArray, ne, notLike, sql } from "drizzle-orm"
import { PREVIEW_EMAIL_LIKE } from "@/lib/demo-roles"
import type { Tx } from "@/db"
import { organisationInvitations, organisationMembers, user } from "@/db/schema"
import { INVITATION_TTL_MS, invitationDisplayStatus, type OrgRole } from "@/lib/organisation-invitations"
import { checkDeactivation, checkRemoval, checkRoleChange, type RuleViolation, type TeamStatus } from "./rules"

export type Actor = { userId: string; role: string; organisationId: string }
export type MemberRow = { memberId: string; userId: string; name: string; email: string; role: string; active: boolean; joinedAt: string }
export type InvitationRow = { id: string; email: string; role: string; status: TeamStatus; expiresAt: string; createdAt: string }

export async function listTeam(tx: Tx, organisationId: string): Promise<{ members: MemberRow[]; invitations: InvitationRow[] }> {
  const members = await tx
    .select({
      memberId: organisationMembers.id,
      userId: organisationMembers.userId,
      name: user.name,
      email: user.email,
      role: organisationMembers.role,
      banned: user.banned,
      joinedAt: organisationMembers.createdAt,
    })
    .from(organisationMembers)
    .innerJoin(user, eq(organisationMembers.userId, user.id))
    .where(and(eq(organisationMembers.organisationId, organisationId), notLike(user.email, PREVIEW_EMAIL_LIKE)))
    .orderBy(asc(user.name))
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
      memberId: m.memberId,
      userId: m.userId,
      name: m.name,
      email: m.email,
      role: m.role,
      active: !m.banned,
      joinedAt: m.joinedAt.toISOString(),
    })),
    invitations: invitations.map((i) => ({
      id: i.id,
      email: i.email,
      role: i.role,
      status: invitationDisplayStatus(i.status, i.expiresAt) as TeamStatus,
      expiresAt: i.expiresAt.toISOString(),
      createdAt: i.createdAt.toISOString(),
    })),
  }
}

async function lockedTarget(tx: Tx, actor: Actor, memberId: string) {
  await tx.execute(sql`SELECT id FROM public.organisations WHERE id = ${actor.organisationId}::uuid FOR UPDATE`)
  const [target] = await tx
    .select({ id: organisationMembers.id, userId: organisationMembers.userId, role: organisationMembers.role, banned: user.banned })
    .from(organisationMembers)
    .innerJoin(user, eq(organisationMembers.userId, user.id))
    .where(and(eq(organisationMembers.id, memberId), eq(organisationMembers.organisationId, actor.organisationId)))
    .limit(1)
  if (!target) return null
  const rows = await tx
    .select({ role: organisationMembers.role, banned: user.banned })
    .from(organisationMembers)
    .innerJoin(user, eq(organisationMembers.userId, user.id))
    .where(eq(organisationMembers.organisationId, actor.organisationId))
  const privileged = rows.filter((r) => r.role === "owner" || r.role === "admin")
  const facts = {
    actorRole: actor.role,
    actorUserId: actor.userId,
    targetUserId: target.userId,
    targetRole: target.role,
    ownerCount: rows.filter((r) => r.role === "owner").length,
    privilegedCount: privileged.length,
    activePrivilegedCount: privileged.filter((r) => !r.banned).length,
  }
  return { target, facts }
}

export type Outcome<T> = ({ ok: true } & T) | ({ ok: false } & RuleViolation)
const notFound = { ok: false as const, status: 400 as const, error: "Member not found." }

export async function changeMemberRole(
  tx: Tx,
  actor: Actor,
  memberId: string,
  newRole: OrgRole,
): Promise<Outcome<{ userId: string; previousRole: string; memberId: string }>> {
  const found = await lockedTarget(tx, actor, memberId)
  if (!found) return notFound
  const violation = checkRoleChange(found.facts, newRole)
  if (violation) return { ok: false, ...violation }
  await tx
    .update(organisationMembers)
    .set({ role: newRole, updatedAt: new Date() })
    .where(and(eq(organisationMembers.id, found.target.id), eq(organisationMembers.organisationId, actor.organisationId)))
  return { ok: true, userId: found.target.userId, previousRole: found.target.role, memberId: found.target.id }
}

export async function removeMember(
  tx: Tx,
  actor: Actor,
  memberId: string,
): Promise<Outcome<{ userId: string; role: string; memberId: string }>> {
  const found = await lockedTarget(tx, actor, memberId)
  if (!found) return notFound
  const violation = checkRemoval(found.facts)
  if (violation) return { ok: false, ...violation }
  // Only the membership goes. The person's account and every record they created (leads, quotations, audit entries) stay as history.
  await tx
    .delete(organisationMembers)
    .where(and(eq(organisationMembers.id, found.target.id), eq(organisationMembers.organisationId, actor.organisationId)))
  return { ok: true, userId: found.target.userId, role: found.target.role, memberId: found.target.id }
}

/** Validates a deactivate/activate request; the caller performs the sign-in ban with the returned user id. */
export async function prepareActivation(
  tx: Tx,
  actor: Actor,
  memberId: string,
  active: boolean,
  organisationCount: (userId: string) => Promise<number>,
): Promise<Outcome<{ userId: string; role: string; wasActive: boolean }>> {
  const found = await lockedTarget(tx, actor, memberId)
  if (!found) return notFound
  if (!active) {
    const violation = checkDeactivation({ ...found.facts, organisationCount: await organisationCount(found.target.userId) })
    if (violation) return { ok: false, ...violation }
  } else if (found.target.role === "owner" && actor.role !== "owner") {
    return { ok: false, status: 403, error: "Only an organisation owner can reactivate another owner." }
  }
  return { ok: true, userId: found.target.userId, role: found.target.role, wasActive: !found.target.banned }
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
  const [member] = await tx
    .select({ id: organisationMembers.id })
    .from(organisationMembers)
    .innerJoin(user, eq(organisationMembers.userId, user.id))
    .where(and(eq(organisationMembers.organisationId, organisationId), sql`lower(${user.email}) = lower(${row.email})`))
    .limit(1)
  if (member) return { ok: false, status: 409, error: "This person is already a member of the organisation." }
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
