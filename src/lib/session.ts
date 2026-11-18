/**
 * Data Access Layer for the signed-in user. Every page, server action and route handler that
 * touches MIS data calls one of these – the sidebar hiding items is NOT the security boundary.
 */
import "server-only"
import { cache } from "react"
import { headers } from "next/headers"
import { redirect } from "next/navigation"
import { ensureDatabase } from "@/db/bootstrap"
import { getAuth } from "@/lib/auth"
import { can, isRole, type Permission, type Role } from "@/lib/permissions"

export type CurrentUser = { id: string; name: string; email: string; role: Role }

export class PermissionError extends Error {
  constructor(message = "You do not have permission to do this.") {
    super(message)
    this.name = "PermissionError"
  }
}

/** Cached per request (React cache) so several components can ask for the user. */
export const getCurrentUser = cache(async function getCurrentUser(): Promise<CurrentUser | null> {
  await ensureDatabase()
  const session = await getAuth().api.getSession({ headers: await headers() })
  if (!session?.user) return null
  const u = session.user as typeof session.user & { role?: string | null; banned?: boolean | null }
  if (u.banned) return null
  return { id: u.id, name: u.name, email: u.email, role: isRole(u.role) ? u.role : "viewer" }
})

/** For pages: redirect to login when signed out, to the dashboard with a notice when not allowed. */
export async function requirePage(permission: Permission = "reports:view"): Promise<CurrentUser> {
  const user = await getCurrentUser()
  if (!user) redirect("/login")
  if (!can(user.role, permission)) redirect("/?denied=1")
  return user
}

/** For server actions and route handlers: throws PermissionError (never redirects). */
export async function requirePermission(permission: Permission): Promise<CurrentUser> {
  const user = await getCurrentUser()
  if (!user) throw new PermissionError("Your session has ended. Please sign in again.")
  if (!can(user.role, permission)) throw new PermissionError()
  return user
}
