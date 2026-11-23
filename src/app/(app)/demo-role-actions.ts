"use server"

import crypto from "node:crypto"
import { eq } from "drizzle-orm"
import { headers } from "next/headers"
import { z } from "zod"
import { withUserContext } from "@/db/rls"
import * as s from "@/db/schema"
import { runAction } from "@/lib/api"
import { audit } from "@/lib/audit"
import { getAuth } from "@/lib/auth"
import { demoRoleEmail, demoRoleName } from "@/lib/demo-roles"
import { ROLE_LABEL, ROLES } from "@/lib/permissions"
import { getCurrentUser, PermissionError, requirePermission } from "@/lib/session"
import { getDataMode } from "@/lib/settings"

/** Ends a demo role preview and restores the administrator's own session. No-op when not previewing. */
export async function leaveDemoRole() {
  return runAction(async () => {
    const user = await getCurrentUser()
    if (!user?.impersonatedBy) return false
    await getAuth().api.stopImpersonating({ headers: await headers() })
    return true
  })
}

/**
 * Switches an administrator (on their own session) to the demo account of `role`. Demo mode only, and only the
 * fixed demo-<role>@example.com accounts – never a real user. "admin" means: stay on the administrator's own account.
 */
export async function viewAsDemoRole(input: { role: string }) {
  return runAction(async () => {
    const role = z.enum(ROLES).parse(input.role)
    const me = await requirePermission("users:manage")
    if (me.impersonatedBy) throw new PermissionError("Return to your own account first.")
    if ((await getDataMode()) !== "demo") throw new PermissionError("Role preview is only available in demo mode.")
    if (role === "admin") return true

    const email = demoRoleEmail(role)
    const [existing] = await withUserContext(me.id, (tx) => tx.select({ id: s.user.id, role: s.user.role }).from(s.user).where(eq(s.user.email, email)))
    if (existing && existing.role !== role) throw new PermissionError(`${email} no longer has the ${ROLE_LABEL[role]} role.`)
    let userId = existing?.id
    if (!userId) {
      // Nobody signs in to this account with a password: it is only entered through this preview.
      const password = crypto.randomBytes(24).toString("base64url")
      const res = await getAuth().api.createUser({ body: { email, password, name: demoRoleName(role), role }, headers: await headers() })
      userId = res.user.id
      await audit({ userId: me.id, userEmail: me.email, action: "user.create", entity: "user", entityId: userId, details: { email, role, demo: true } })
    }
    await getAuth().api.impersonateUser({ body: { userId }, headers: await headers() })
    await audit({ userId: me.id, userEmail: me.email, action: "demo.view_as", entity: "user", entityId: userId, details: { role } })
    return true
  })
}
