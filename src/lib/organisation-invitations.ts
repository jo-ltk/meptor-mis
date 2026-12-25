import { and, eq, lte } from "drizzle-orm"
import type { Db } from "@/db"
import type { Role } from "@/lib/permissions"
import { organisationInvitations, organisationMembers, user as userTable } from "@/db/schema"

/**
 * Organisation invitation rules shared by the invitation API and the admin "Add user" action.
 * The role list and role parsing are pure (no server-only imports) so they can be unit tested.
 */
export const ORG_ROLES = ["owner", "admin", "manager", "employee", "recruiter", "viewer"] as const
export type OrgRole = (typeof ORG_ROLES)[number]

export const ORG_ROLE_LABEL: Record<OrgRole, string> = {
  owner: "Owner",
  admin: "Administrator",
  manager: "MIS Manager",
  employee: "Employee",
  recruiter: "Recruiter",
  viewer: "Viewer",
}

/**
 * The application role (permissions.ts) that an organisation role grants. There is no second permission table: an owner holds every
 * administrator permission, the other roles map one to one. Session lookup uses this so a person's permissions follow their ROLE IN
 * THE ACTIVE ORGANISATION, not a single platform-wide role.
 */
export function appRoleForOrgRole(role: OrgRole): Role {
  return role === "owner" ? "admin" : role
}

export function isOrgRole(value: unknown): value is OrgRole {
  return typeof value === "string" && (ORG_ROLES as readonly string[]).includes(value)
}

/** A missing role defaults to viewer; a role that is present but not a defined organisation role is rejected. */
export function parseInvitationRole(value: unknown): { ok: true; role: OrgRole } | { ok: false } {
  if (value === undefined || value === null || value === "") return { ok: true, role: "viewer" }
  return isOrgRole(value) ? { ok: true, role: value } : { ok: false }
}

export function normaliseInvitationEmail(value: unknown): string | null {
  const email = typeof value === "string" ? value.trim().toLowerCase() : ""
  return email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null
}

export function invitationDisplayStatus(status: string, expiresAt: Date, now = new Date()): string {
  return status === "pending" && expiresAt.getTime() <= now.getTime() ? "expired" : status
}

export const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000

export type CreateInvitationResult =
  | { conflict: string }
  | { created: { id: string; email: string; role: string; status: string; expiresAt: Date } }

/**
 * Creates a pending invitation inside an organisation-scoped transaction. Duplicate protection is enforced by the database
 * (partial unique index organisation_invitations_one_pending_per_email, migration 0041), so two concurrent requests for the same
 * e-mail cannot both succeed: the loser gets a conflict instead of a second pending row.
 */
export async function createOrganisationInvitation(
  tx: Db,
  input: { organisationId: string; invitedByUserId: string; email: string; role: OrgRole; tokenHash: string; now?: Date },
): Promise<CreateInvitationResult> {
  const now = input.now ?? new Date()
  const [existingMember] = await tx
    .select({ id: organisationMembers.id })
    .from(organisationMembers)
    .innerJoin(userTable, eq(organisationMembers.userId, userTable.id))
    .where(and(eq(organisationMembers.organisationId, input.organisationId), eq(userTable.email, input.email)))
    .limit(1)
  if (existingMember) return { conflict: "This user is already a member of the organisation." }

  // An expired invitation is still "pending" in the table; retire it so it does not occupy the one-pending slot.
  await tx
    .update(organisationInvitations)
    .set({ status: "expired" })
    .where(
      and(
        eq(organisationInvitations.organisationId, input.organisationId),
        eq(organisationInvitations.email, input.email),
        eq(organisationInvitations.status, "pending"),
        lte(organisationInvitations.expiresAt, now),
      ),
    )

  const [created] = await tx
    .insert(organisationInvitations)
    .values({
      organisationId: input.organisationId,
      email: input.email,
      role: input.role,
      tokenHash: input.tokenHash,
      invitedByUserId: input.invitedByUserId,
      status: "pending",
      expiresAt: new Date(now.getTime() + INVITATION_TTL_MS),
    })
    .onConflictDoNothing()
    .returning({
      id: organisationInvitations.id,
      email: organisationInvitations.email,
      role: organisationInvitations.role,
      status: organisationInvitations.status,
      expiresAt: organisationInvitations.expiresAt,
    })
  if (!created) return { conflict: "An active invitation already exists for this email." }
  return { created }
}
