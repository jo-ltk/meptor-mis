"use server"

import crypto from "node:crypto"
import { eq, sql } from "drizzle-orm"
import { headers } from "next/headers"
import { z } from "zod"
import { getAuthDb, getDb } from "@/db"
import * as s from "@/db/schema"
import { runAction } from "@/lib/api"
import { audit } from "@/lib/audit"
import { getAuth } from "@/lib/auth"
import { demoRoleEmail, demoRoleName } from "@/lib/demo-roles"
import { requireOrganisationPermission } from "@/lib/organisation-permissions"
import { ROLE_LABEL, ROLES } from "@/lib/permissions"
import { getCurrentUser, PermissionError, requirePermission } from "@/lib/session"

/** Ends a role preview and restores the administrator's own session. No-op when not previewing. */
export async function leaveDemoRole() {
  return runAction(async () => {
    const user = await getCurrentUser()
    if (!user?.impersonatedBy) return false
    await getAuth().api.stopImpersonating({ headers: await headers() })
    return true
  })
}

/**
 * Switches an administrator (on their own session) to the preview account of `role` in their active organisation. Each organisation
 * has its own preview accounts (preview-<role>-<organisation id>@example.com), and each is a member of that organisation only, so the
 * preview shows exactly that organisation's data with that role, and the tenant guard allows the impersonation. Never a real user.
 * "admin" means: stay on the administrator's own account.
 */
export async function viewAsDemoRole(input: { role: string }) {
  return runAction(async () => {
    const role = z.enum(ROLES).parse(input.role)
    const me = await requirePermission("users:manage")
    if (me.impersonatedBy) throw new PermissionError("Return to your own account first.")
    if (role === "admin") return true
    const { membership } = await requireOrganisationPermission("org:members:manage")
    const organisationId = membership.organisationId

    const email = demoRoleEmail(role, organisationId)
    // Looked up by its organisation-specific address through the auth role: before it joins, RLS on "user" would hide it.
    const [existing] = await getAuthDb().select({ id: s.user.id, role: s.user.role }).from(s.user).where(eq(s.user.email, email))
    if (existing && existing.role !== role) throw new PermissionError(`${email} no longer has the ${ROLE_LABEL[role]} role.`)
    let userId = existing?.id
    if (!userId) {
      // Nobody signs in to this account with a password: it is only entered through this preview.
      const password = crypto.randomBytes(24).toString("base64url")
      userId = (await getAuth().api.createUser({ body: { email, password, name: demoRoleName(role), role } })).user.id
      await audit({
        userId: me.id,
        userEmail: me.email,
        organisationId,
        action: "user.create",
        entity: "user",
        entityId: userId,
        details: { email, role, demo: true },
      })
    }
    // Make sure it belongs to this organisation (also repairs an account left behind by an earlier failed switch).
    const res = await getDb().execute(sql`SELECT public.app_is_org_member(${userId}, ${organisationId}::uuid) AS ok`)
    const rows = Array.isArray(res) ? (res as unknown as { ok: boolean }[]) : ((res as unknown as { rows?: { ok: boolean }[] }).rows ?? [])
    if (rows[0]?.ok !== true)
      await getDb().execute(sql`SELECT public.app_add_organisation_member(${me.id}, ${organisationId}::uuid, ${userId}, ${role})`)

    await getAuth().api.startRolePreview({ body: { userId }, headers: await headers() })
    await audit({
      userId: me.id,
      userEmail: me.email,
      organisationId,
      action: "demo.view_as",
      entity: "user",
      entityId: userId,
      details: { role },
    })
    return true
  })
}
