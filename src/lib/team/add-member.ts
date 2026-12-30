import "server-only"
import { isAPIError } from "better-auth/api"
import { eq, sql } from "drizzle-orm"
import { rowsOf } from "@/db/rows"
import { getAuthDb, getDb } from "@/db"
import * as s from "@/db/schema"
import { audit } from "@/lib/audit"
import { getAuth } from "@/lib/auth"
import { isPreviewEmail } from "@/lib/demo-roles"
import { assertSeatAvailable } from "@/lib/licence/enforcement"
import { withActiveOrganisationContext } from "@/lib/organisation-context"
import type { OrgRole } from "@/lib/organisation-roles"
import { appRoleForOrgRole } from "@/lib/organisation-roles"
import { isReservedEmail } from "@/lib/reserved-emails"
import { PermissionError, type CurrentUser } from "@/lib/session"
import { revokeInvitationsFor } from "@/lib/team/service"
import { markTemporaryPassword } from "@/lib/temporary-password"

export type NewMember = { name: string; email: string; role: OrgRole; password: string }

/**
 * Creates a sign-in with a temporary password AND adds it to the organisation in one step, so the person can sign in at once.
 * The caller must already have checked the administrator's permission. The database function app_add_organisation_member re-checks
 * that the actor is an owner/administrator of the organisation (migration 0048). The sign-in is created after the checks commit
 * (Better Auth cannot run inside the open transaction on the single-connection local database).
 */
export async function addMemberWithSignIn(
  actor: CurrentUser,
  organisationId: string,
  input: NewMember,
): Promise<{ userId: string; memberId: string }> {
  const email = input.email.trim().toLowerCase()
  // Reserved for "View as role", or an address that carries rights by itself: only somebody who already has them may add the latter.
  if (isPreviewEmail(email) || (isReservedEmail(email) && !isReservedEmail(actor.email)))
    throw new PermissionError("Use a different email address.")
  await withActiveOrganisationContext(actor.id, organisationId, async (tx) => {
    const [exists] = await tx.select({ id: s.user.id }).from(s.user).where(eq(s.user.email, email))
    if (exists) throw new PermissionError("A user with this email already exists.")
    await assertSeatAvailable(tx, actor, organisationId)
  })
  // Better Auth's own role is the account role; the organisation role decides permissions inside this organisation.
  const userId = (
    await getAuth()
      .api.createUser({
        body: { name: input.name.trim(), email, password: input.password, role: appRoleForOrgRole(input.role) },
      })
      // The check above sees only this organisation's members; an account held elsewhere is refused here.
      .catch((e: unknown) => {
        if (isAPIError(e) && e.body?.code === "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL")
          throw new PermissionError("This email is not available. Please use a different email.")
        throw e
      })
  ).user.id
  try {
    const res = await getDb().execute(
      sql`SELECT public.app_add_organisation_member(${actor.id}, ${organisationId}::uuid, ${userId}, ${input.role}) AS id`,
    )
    const rows = rowsOf<{ id: string }>(res)
    const memberId = rows[0]?.id
    if (!memberId) throw new PermissionError("The person could not be added.")
    await markTemporaryPassword(userId)
    // Added directly: an invitation that is still open would let them back in after they are removed.
    await withActiveOrganisationContext(actor.id, organisationId, (tx) => revokeInvitationsFor(tx, organisationId, email))
    await audit({
      userId: actor.id,
      userEmail: actor.email,
      organisationId,
      action: "user.create",
      entity: "user",
      entityId: userId,
      details: { email, role: input.role },
    })
    return { userId, memberId }
  } catch (e) {
    // Do not leave a sign-in that belongs to nobody behind.
    await getAuthDb()
      .delete(s.user)
      .where(eq(s.user.id, userId))
      .catch(() => {})
    throw e
  }
}
