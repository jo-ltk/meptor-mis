"use server"

import { isAPIError } from "better-auth/api"
import { and, eq } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { headers } from "next/headers"
import { z } from "zod"
import { getAuthDb } from "@/db"
import { withActiveOrganisationContext } from "@/lib/organisation-context"
import { addMemberWithSignIn } from "@/lib/team/add-member"
import { assertSeatAvailable } from "@/lib/licence/enforcement"
import { prepareActivation } from "@/lib/team/service"
import * as s from "@/db/schema"
import { friendlyError, runAction, type ActionResult } from "@/lib/api"
import { audit } from "@/lib/audit"
import { getAuth } from "@/lib/auth"
import { endAllSessionsOf } from "@/lib/end-sessions"
import { requireOrganisationPermission } from "@/lib/organisation-permissions"
import { ROLES } from "@/lib/permissions"
import { PermissionError, requirePermission } from "@/lib/session"

/** Team counts live on the users + organisation pages; every change also writes an audit row. */
function revalidateTeamPages() {
  for (const path of ["/dashboard/admin/users", "/dashboard/admin/organisation", "/dashboard/admin/audit"]) revalidatePath(path)
}

const createSchema = z.object({
  name: z.string().trim().min(2, "Enter a name.").max(100),
  email: z.email("Enter a valid email."),
  role: z.enum(ROLES),
  password: z.string().min(12, "Use at least 12 characters.").max(128),
})

/**
 * "Add user": creates the sign-in with a temporary password AND adds the person to this organisation with the chosen role in one
 * step, so they can sign in straight away. Creating accounts over the HTTP admin endpoint is still refused
 * (src/lib/admin-tenant-guard.ts); this server action is the path.
 */
export async function createUser(input: z.infer<typeof createSchema>): Promise<ActionResult<{ userId: string }>> {
  try {
    const me = await requirePermission("users:manage")
    const v = createSchema.parse(input)
    // The session may not store an active organisation: resolve it (and require member-management rights) from the verified membership.
    const { membership } = await requireOrganisationPermission("org:members:manage")
    const { userId } = await addMemberWithSignIn(me, membership.organisationId, {
      name: v.name,
      email: v.email,
      role: v.role,
      password: v.password,
    })
    revalidateTeamPages()
    return { ok: true, data: { userId } }
  } catch (e) {
    return { ok: false, error: friendlyError(e) }
  }
}

const activationSchema = z.object({ memberId: z.string().uuid(), active: z.boolean() })

/**
 * Deactivate or reactivate a member's sign-in. Allowed only for people who belong to this organisation alone (the ban is platform-wide)
 * and never for the last active administrator. Deactivating ends their sessions; records they created and the audit history stay.
 * The ban is written through the auth role directly: Better Auth's admin endpoint authorises by platform role, not organisation role.
 * The checks run under the organisation lock; the ban is written after that transaction commits (see createUser for why).
 */
export async function setMemberActive(input: { memberId: string; active: boolean }): Promise<ActionResult<true>> {
  try {
    const { user: me, membership } = await requireOrganisationPermission("org:members:manage")
    const v = activationSchema.parse(input)
    const outcome = await withActiveOrganisationContext(me.id, membership.organisationId, async (tx) => {
      // Deactivated people do not hold a licence seat, so bringing one back must fit the user limit.
      if (v.active) await assertSeatAvailable(tx, me, membership.organisationId)
      return prepareActivation(tx, v.memberId, v.active)
    })
    if (!outcome.ok) throw new PermissionError(outcome.error)
    if (v.active)
      await getAuthDb()
        .update(s.user)
        .set({ banned: false, banReason: null, banExpires: null, updatedAt: new Date() })
        .where(eq(s.user.id, outcome.userId))
    else {
      await getAuthDb()
        .update(s.user)
        .set({ banned: true, banReason: "Deactivated by administrator", updatedAt: new Date() })
        .where(eq(s.user.id, outcome.userId))
      await endAllSessionsOf(outcome.userId)
    }
    await audit({
      userId: me.id,
      userEmail: me.email,
      organisationId: membership.organisationId,
      action: v.active ? "organisation.member_activated" : "organisation.member_deactivated",
      entity: "organisation_member",
      entityId: v.memberId,
      details: { targetUserId: outcome.userId, role: outcome.role },
    })
    revalidateTeamPages()
    return { ok: true, data: true }
  } catch (e) {
    return { ok: false, error: friendlyError(e) }
  }
}

const detailsSchema = z.object({ memberId: z.string().uuid(), name: z.string().trim().min(2, "Enter a name.").max(100) })

/**
 * Correct a member's name (or your own). The person is found through their membership of this organisation, never by bare
 * user id; for someone else the same database checks as deactivation apply (this organisation only, owners protected).
 * The e-mail address is their sign-in and is not edited here.
 */
export async function updateMemberDetails(input: { memberId: string; name: string }): Promise<ActionResult<true>> {
  try {
    const { user: me, membership } = await requireOrganisationPermission("org:members:manage")
    const v = detailsSchema.parse(input)
    const userId = await withActiveOrganisationContext(me.id, membership.organisationId, async (tx) => {
      const [own] = await tx
        .select({ id: s.organisationMembers.id })
        .from(s.organisationMembers)
        .where(
          and(
            eq(s.organisationMembers.id, v.memberId),
            eq(s.organisationMembers.organisationId, membership.organisationId),
            eq(s.organisationMembers.userId, me.id),
          ),
        )
      if (own) return me.id
      // A validation only: nothing is written by it.
      const outcome = await prepareActivation(tx, v.memberId, true)
      if (!outcome.ok) throw new PermissionError(outcome.error)
      return outcome.userId
    })
    await getAuthDb().update(s.user).set({ name: v.name, updatedAt: new Date() }).where(eq(s.user.id, userId))
    await audit({
      userId: me.id,
      userEmail: me.email,
      organisationId: membership.organisationId,
      action: "organisation.member_updated",
      entity: "organisation_member",
      entityId: v.memberId,
      details: { targetUserId: userId, name: v.name },
    })
    revalidateTeamPages()
    return { ok: true, data: true }
  } catch (e) {
    return { ok: false, error: friendlyError(e) }
  }
}

export async function resetPassword(input: { userId: string; password: string }) {
  return runAction(async () => {
    const me = await requirePermission("users:manage")
    const password = z.string().min(12, "Use at least 12 characters.").max(128).parse(input.password)
    const userId = z.string().min(1).parse(input.userId)
    try {
      await getAuth().api.setMemberPassword({ body: { userId, newPassword: password }, headers: await headers() })
    } catch (e) {
      // Say why it was refused (an owner, or a person who also works elsewhere), instead of "Something went wrong".
      // Not instanceof: getAuth() may come from another bundle, with its own copy of the class.
      if (isAPIError(e) && (e.status === "FORBIDDEN" || e.status === "BAD_REQUEST")) throw new PermissionError(e.message)
      throw e
    }
    await audit({ userId: me.id, userEmail: me.email, action: "user.reset_password", entity: "user", entityId: userId })
    revalidateTeamPages()
    return true
  }, { deadlineMs: null })
}
