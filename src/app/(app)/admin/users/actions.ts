"use server"

import { and, eq, ne, sql } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { headers } from "next/headers"
import { z } from "zod"
import { withActiveOrganisationContext } from "@/lib/organisation-context"
import * as s from "@/db/schema"
import { runAction } from "@/lib/api"
import { audit } from "@/lib/audit"
import { getAuth } from "@/lib/auth"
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

export async function createUser(input: z.infer<typeof createSchema>) {
  return runAction(async () => {
    const me = await requirePermission("users:manage")
    const v = createSchema.parse(input)
    const [exists] = await withActiveOrganisationContext(me.id, me.activeOrganisationId, (tx) => tx.select({ id: s.user.id }).from(s.user).where(eq(s.user.email, v.email.toLowerCase())))
    if (exists) throw new PermissionError("A user with this email already exists.")
    const res = await getAuth().api.createUser({ body: { name: v.name, email: v.email.toLowerCase(), password: v.password, role: v.role }, headers: await headers() })
    await audit({ userId: me.id, userEmail: me.email, action: "user.create", entity: "user", entityId: res.user.id, details: { email: v.email, role: v.role } })
    revalidatePath("/admin/users")
    return true
  })
}

export async function setRole(input: { userId: string; role: string }) {
  return runAction(async () => {
    const me = await requirePermission("users:manage")
    const role = z.enum(ROLES).parse(input.role)
    if (input.userId === me.id && role !== "admin" && (await otherActiveAdmins(me.id, me.id)) === 0) throw new PermissionError("You are the only administrator – add another administrator first.")
    await getAuth().api.setRole({ body: { userId: input.userId, role }, headers: await headers() })
    await audit({ userId: me.id, userEmail: me.email, action: "user.set_role", entity: "user", entityId: input.userId, details: { role } })
    revalidatePath("/admin/users")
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
    revalidatePath("/admin/users")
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
