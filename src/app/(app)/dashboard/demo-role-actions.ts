"use server"

import crypto from "node:crypto"
import { and, eq, isNull, sql } from "drizzle-orm"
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
 * The address can be guessed, so an account found under it is not trusted: see below.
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
    let userId: string | undefined = existing?.id
    let joined = false
    if (userId) {
      const res = await getDb().execute(
        sql`SELECT public.app_is_org_member(${userId}, ${organisationId}::uuid) AS joined, public.app_member_organisation_count(${userId}) AS total`,
      )
      type Row = { joined: boolean; total: number }
      const [row] = Array.isArray(res) ? (res as unknown as Row[]) : ((res as unknown as { rows?: Row[] }).rows ?? [])
      joined = row?.joined === true
      if (!row || Number(row.total) > (joined ? 1 : 0)) throw new PermissionError("This role preview is not available.")
      // Not one of ours yet (an earlier failed switch, or prepared by somebody else): start again with a fresh account.
      if (!joined) {
        await getAuthDb().delete(s.user).where(eq(s.user.id, userId))
        userId = undefined
      }
    }
    if (joined && existing?.role !== role) throw new PermissionError(`${email} no longer has the ${ROLE_LABEL[role]} role.`)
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
    // This account is only ever entered through a preview: remove every other way in (password, linked sign-in, open session).
    await getAuthDb().delete(s.account).where(eq(s.account.userId, userId))
    await getAuthDb()
      .delete(s.session)
      .where(and(eq(s.session.userId, userId), isNull(s.session.impersonatedBy)))
    if (!joined)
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
