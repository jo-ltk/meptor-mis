/**
 * Data Access Layer for the signed-in user. Every page, server action and route handler that
 * touches MIS data calls one of these – the sidebar hiding items is NOT the security boundary.
 */
import "server-only"
import { cache } from "react"
import { AsyncLocalStorage } from "node:async_hooks"
import { headers } from "next/headers"
import { redirect } from "next/navigation"
import { ensureDatabase } from "@/db/bootstrap"
import { getAuth } from "@/lib/auth"
import { can, isRole, type Permission, type Role } from "@/lib/permissions"
import { resolveActiveOrganisation } from "@/lib/organisation-context"

/** impersonatedBy: id of the administrator who started this session as a demo role preview (null for a normal sign-in). */
export type CurrentUser = { id: string; name: string; email: string; role: Role; twoFactorEnabled: boolean; impersonatedBy: string | null; activeOrganisationId?: string | null; sessionId?: string | null }
const requestUser = new AsyncLocalStorage<CurrentUser>()

export function withRequestUser<T>(user: CurrentUser, fn: () => Promise<T>): Promise<T> {
  return requestUser.run(user, fn)
}

export function getRequestUser(): CurrentUser | undefined {
  return requestUser.getStore()
}

export class PermissionError extends Error {
  constructor(message = "You do not have permission to do this.") {
    super(message)
    this.name = "PermissionError"
  }
}

/** No valid session (signed out, expired, revoked or banned): APIs answer 401. A signed-in user who is not allowed gets 403. */
export class SessionEndedError extends PermissionError {
  constructor() {
    super("Your session has ended. Please sign in again.")
    this.name = "SessionEndedError"
  }
}

const lookups = new Map<string, Promise<CurrentUser | null>>()

/**
 * React cache() did not dedupe across the layout and page render passes: each request looked the session up twice, and every
 * lookup is two sequential round trips (~190 ms each from Vercel to Supabase). Memoise per request instead. The key is the
 * platform request id plus the cookie header, so it can never be shared between requests or users; the entry is dropped after 10 s.
 */
export const getCurrentUser = cache(async function getCurrentUser(): Promise<CurrentUser | null> {
  const hdrs = await headers()
  const rid = hdrs.get("x-vercel-id")
  if (!rid) return lookupUser(hdrs)
  const key = `${rid}|${hdrs.get("cookie") ?? ""}`
  let p = lookups.get(key)
  if (!p) {
    p = lookupUser(hdrs)
    lookups.set(key, p)
    setTimeout(() => lookups.delete(key), 10_000).unref?.()
  }
  return p
})

async function lookupUser(hdrs: Awaited<ReturnType<typeof headers>>): Promise<CurrentUser | null> {
  await ensureDatabase()
  const session = await getAuth().api.getSession({ headers: hdrs })
  if (!session?.user) return null
  const u = session.user as typeof session.user & { role?: string | null; banned?: boolean | null; twoFactorEnabled?: boolean }
  if (u.banned) return null
  const sess = session.session as { id?: string; impersonatedBy?: string | null; activeOrganisationId?: string | null }
  const impersonatedBy = sess.impersonatedBy ?? null
  const activeOrganisationId = sess.activeOrganisationId ?? null
  const sessionId = sess.id ?? null
  return { id: u.id, name: u.name, email: u.email, role: isRole(u.role) ? u.role : "viewer", twoFactorEnabled: u.twoFactorEnabled === true, impersonatedBy, activeOrganisationId, sessionId }
}

const hasActiveOrganisation = cache(async (user: CurrentUser) => !!(await resolveActiveOrganisation(user.id, user.activeOrganisationId)))

/** For pages: redirect to login when signed out, to the dashboard with a notice when not allowed. */
export async function requirePage(permission: Permission = "reports:view"): Promise<CurrentUser> {
  const user = await getCurrentUser()
  if (!user) redirect("/login")
  // A signed-in user without an organisation has no tenant data to show: send them to onboarding, never to a crashing page.
  if (!(await hasActiveOrganisation(user))) redirect("/dashboard/onboarding")
  if (!can(user.role, permission)) {
    // Send the user to a page their role CAN open. Roles without report access (Employee) have no dashboard, and
    // redirecting them to "/dashboard?denied=1" - the dashboard itself - would loop forever.
    redirect(can(user.role, "reports:view") ? "/dashboard?denied=1" : can(user.role, "bd:view") ? "/dashboard/business-development?denied=1" : "/login")
  }
  return user
}

/** For server actions and route handlers: throws PermissionError (never redirects). */
export async function requirePermission(permission: Permission): Promise<CurrentUser> {
  const user = getRequestUser() ?? await getCurrentUser()
  if (!user) throw new SessionEndedError()
  if (!can(user.role, permission)) throw new PermissionError()
  return user
}
