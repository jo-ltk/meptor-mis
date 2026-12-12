"use server"

import { and, eq, sql } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { headers } from "next/headers"
import { createHash, randomBytes } from "node:crypto"
import { z } from "zod"
import { getAuthDb } from "@/db"
import { withActiveOrganisationContext } from "@/lib/organisation-context"
import { prepareActivation } from "@/lib/team/service"
import * as s from "@/db/schema"
import { friendlyError, runAction, type ActionResult } from "@/lib/api"
import { audit } from "@/lib/audit"
import { assertSeatAvailable } from "@/lib/licence/enforcement"
import { getAuth } from "@/lib/auth"
import { createOrganisationInvitation } from "@/lib/organisation-invitations"
import { requireOrganisationPermission } from "@/lib/organisation-permissions"
import { ROLES } from "@/lib/permissions"
import { PermissionError, requirePermission } from "@/lib/session"

const createSchema = z.object({
  name: z.string().trim().min(2, "Enter a name.").max(100),
  email: z.email("Enter a valid email."),
  role: z.enum(ROLES),
  password: z.string().min(12, "Use at least 12 characters.").max(128),
})

/**
 * "Add user": creates the sign-in (there is no public sign-up) AND a pending organisation invitation in one step. Membership and
 * role in the organisation only exist once the person accepts the invitation, exactly like any other invitee. Creating accounts
 * over the HTTP admin endpoint is refused (src/lib/admin-tenant-guard.ts), so this is the only path.
 */
export async function createUser(input: z.infer<typeof createSchema>): Promise<ActionResult<{ acceptUrl: string }>> {
  try {
    const me = await requirePermission("users:manage")
    const v = createSchema.parse(input)
    const email = v.email.toLowerCase()
    // The session may not store an active organisation: resolve it (and require invitation rights) from the verified membership.
    const { membership } = await requireOrganisationPermission("org:invitations:manage")
    const organisationId = membership.organisationId
    const rawToken = randomBytes(32).toString("hex")
    // Database checks and the invitation run in one organisation-scoped transaction. The sign-in is created AFTER it commits: on the
    // single-connection local database, calling Better Auth from inside an open transaction would wait on that transaction forever.
    const invited = await withActiveOrganisationContext(me.id, organisationId, async (tx) => {
      const [exists] = await tx.select({ id: s.user.id }).from(s.user).where(eq(s.user.email, email))
      if (exists) throw new PermissionError("A user with this email already exists.")
      const [pending] = await tx
        .select({ id: s.organisationInvitations.id })
        .from(s.organisationInvitations)
        .where(and(eq(s.organisationInvitations.organisationId, organisationId), eq(s.organisationInvitations.email, email), eq(s.organisationInvitations.status, "pending"), sql`${s.organisationInvitations.expiresAt} > now()`))
      if (pending) throw new PermissionError("An active invitation already exists for this email.")
      await assertSeatAvailable(tx, me, organisationId)
      const result = await createOrganisationInvitation(tx, {
        organisationId,
        invitedByUserId: me.id,
        email,
        role: v.role,
        tokenHash: createHash("sha256").update(rawToken).digest("hex"),
      })
      if ("conflict" in result) throw new PermissionError(result.conflict)
      return result.created
    })
    let userId: string
    try {
      // Server-side call without the request headers: the organisation administrator was already authorised above, and Better Auth would
      // otherwise re-check the PLATFORM role, which an organisation administrator does not necessarily hold.
      userId = (await getAuth().api.createUser({ body: { name: v.name, email, password: v.password, role: v.role } })).user.id
    } catch (e) {
      // No sign-in was created: do not leave a dangling invitation behind.
      await withActiveOrganisationContext(me.id, organisationId, (tx) => tx.update(s.organisationInvitations).set({ status: "revoked" }).where(and(eq(s.organisationInvitations.id, invited.id), eq(s.organisationInvitations.organisationId, organisationId)))).catch(() => {})
      throw e
    }
    await audit({ userId: me.id, userEmail: me.email, organisationId, action: "user.create", entity: "user", entityId: userId, details: { email, role: v.role, invitationId: invited.id } })
    revalidatePath("/dashboard/admin/users")
    const baseUrl = process.env.NEXT_PUBLIC_APP_URL || ""
    return { ok: true, data: { acceptUrl: `${baseUrl}/dashboard/invitations/accept?token=${rawToken}` } }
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
    const actor = { userId: me.id, role: membership.role, organisationId: membership.organisationId }
    const outcome = await withActiveOrganisationContext(me.id, membership.organisationId, (tx) =>
      prepareActivation(tx, actor, v.memberId, v.active, async (userId) => {
        const res = await tx.execute(sql`SELECT public.app_member_organisation_count(${userId}) AS n`)
        const rows = Array.isArray(res) ? (res as unknown as { n: number }[]) : ((res as unknown as { rows?: { n: number }[] }).rows ?? [])
        return Number(rows[0]?.n ?? 0)
      }),
    )
    if (!outcome.ok) throw new PermissionError(outcome.error)
    if (v.active) await getAuthDb().update(s.user).set({ banned: false, banReason: null, banExpires: null, updatedAt: new Date() }).where(eq(s.user.id, outcome.userId))
    else {
      await getAuthDb().update(s.user).set({ banned: true, banReason: "Deactivated by administrator", updatedAt: new Date() }).where(eq(s.user.id, outcome.userId))
      await getAuthDb().delete(s.session).where(eq(s.session.userId, outcome.userId))
    }
    await audit({ userId: me.id, userEmail: me.email, organisationId: membership.organisationId, action: v.active ? "organisation.member_activated" : "organisation.member_deactivated", entity: "organisation_member", entityId: v.memberId, details: { targetUserId: outcome.userId, role: outcome.role } })
    revalidatePath("/dashboard/admin/users")
    return { ok: true, data: true }
  } catch (e) {
    return { ok: false, error: friendlyError(e) }
  }
}

export async function resetPassword(input: { userId: string; password: string }) {
  return runAction(async () => {
    const me = await requirePermission("users:manage")
    const password = z.string().min(12, "Use at least 12 characters.").max(128).parse(input.password)
    await getAuth().api.setUserPassword({ body: { userId: input.userId, newPassword: password }, headers: await headers() })
    await getAuth().api.revokeUserSessions({ body: { userId: input.userId }, headers: await headers() })
    await audit({ userId: me.id, userEmail: me.email, action: "user.reset_password", entity: "user", entityId: input.userId })
    return true
  })
}
