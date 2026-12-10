"use server"

import { and, eq, ne, sql } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { headers } from "next/headers"
import { createHash, randomBytes } from "node:crypto"
import { z } from "zod"
import { withActiveOrganisationContext } from "@/lib/organisation-context"
import * as s from "@/db/schema"
import { runAction } from "@/lib/api"
import { audit } from "@/lib/audit"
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

// The user table is read under the signed-in administrator's verified context (RLS policy user_directory_select).
async function otherActiveAdmins(meId: string, exceptId: string) {
  const [{ n }] = await withActiveOrganisationContext(meId, null, (tx) =>
    tx
      .select({ n: sql<number>`count(*)::int` })
      .from(s.user)
      .where(and(eq(s.user.role, "admin"), ne(s.user.id, exceptId), sql`coalesce(${s.user.banned}, false) = false`))
  )
  return n
}

/**
 * "Add user": creates the sign-in (there is no public sign-up) AND a pending organisation invitation in one step. Membership and
 * role in the organisation only exist once the person accepts the invitation, exactly like any other invitee. Creating accounts
 * over the HTTP admin endpoint is refused (src/lib/admin-tenant-guard.ts), so this is the only path.
 */
export async function createUser(input: z.infer<typeof createSchema>) {
  return runAction(async (tx) => {
    const me = await requirePermission("users:manage")
    const v = createSchema.parse(input)
    const email = v.email.toLowerCase()
    // The session may not store an active organisation: resolve it (and require invitation rights) from the verified membership.
    const { membership } = await requireOrganisationPermission("org:invitations:manage")
    const organisationId = membership.organisationId
    const [exists] = await tx.select({ id: s.user.id }).from(s.user).where(eq(s.user.email, email))
    if (exists) throw new PermissionError("A user with this email already exists.")
    const [pending] = await tx
      .select({ id: s.organisationInvitations.id })
      .from(s.organisationInvitations)
      .where(and(eq(s.organisationInvitations.organisationId, organisationId), eq(s.organisationInvitations.email, email), eq(s.organisationInvitations.status, "pending"), sql`${s.organisationInvitations.expiresAt} > now()`))
    if (pending) throw new PermissionError("An active invitation already exists for this email.")
    const rawToken = randomBytes(32).toString("hex")
    const invited = await createOrganisationInvitation(tx, {
      organisationId,
      invitedByUserId: me.id,
      email,
      role: v.role,
      tokenHash: createHash("sha256").update(rawToken).digest("hex"),
    })
    if ("conflict" in invited) throw new PermissionError(invited.conflict)
    const res = await getAuth().api.createUser({ body: { name: v.name, email, password: v.password, role: v.role }, headers: await headers() })
    await audit({ userId: me.id, userEmail: me.email, action: "user.create", entity: "user", entityId: res.user.id, details: { email, role: v.role, invitationId: invited.created.id } })
    revalidatePath("/dashboard/admin/users")
    const baseUrl = process.env.NEXT_PUBLIC_APP_URL || ""
    return { acceptUrl: `${baseUrl}/invitations/accept?token=${rawToken}` }
  })
}

export async function setRole(input: { userId: string; role: string }) {
  return runAction(async () => {
    const me = await requirePermission("users:manage")
    const role = z.enum(ROLES).parse(input.role)
    if (input.userId === me.id && role !== "admin" && (await otherActiveAdmins(me.id, me.id)) === 0) throw new PermissionError("You are the only administrator – add another administrator first.")
    await getAuth().api.setRole({ body: { userId: input.userId, role }, headers: await headers() })
    await audit({ userId: me.id, userEmail: me.email, action: "user.set_role", entity: "user", entityId: input.userId, details: { role } })
    revalidatePath("/dashboard/admin/users")
    return true
  })
}

export async function setActive(input: { userId: string; active: boolean }) {
  return runAction(async () => {
    const me = await requirePermission("users:manage")
    if (input.userId === me.id) throw new PermissionError("You cannot deactivate your own account.")
    if (input.active) await getAuth().api.unbanUser({ body: { userId: input.userId }, headers: await headers() })
    else {
      const [target] = await withActiveOrganisationContext(me.id, me.activeOrganisationId, (tx) => tx.select().from(s.user).where(eq(s.user.id, input.userId)))
      if (target?.role === "admin" && (await otherActiveAdmins(me.id, input.userId)) === 0) throw new PermissionError("At least one active administrator is required.")
      await getAuth().api.banUser({ body: { userId: input.userId, banReason: "Deactivated by administrator" }, headers: await headers() })
    }
    await audit({ userId: me.id, userEmail: me.email, action: input.active ? "user.activate" : "user.deactivate", entity: "user", entityId: input.userId })
    revalidatePath("/dashboard/admin/users")
    return true
  })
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
