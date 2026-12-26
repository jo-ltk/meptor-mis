import "server-only"
import { sql } from "drizzle-orm"
import { getDb } from "@/db"

/**
 * Better Auth's admin plugin authorises by the GLOBAL user.role only. Left alone, an administrator of organisation A could call
 * /api/auth/admin/* (or the same server API) with another tenant's user id and change that person's role, password or ban state,
 * list every user of the platform, or impersonate them. This guard runs before every admin-plugin endpoint (see src/lib/auth.ts).
 *  - endpoints that act on one user: allowed only when the target belongs to the caller's verified active organisation;
 *  - create-user: refused over HTTP (it would create a sign-in that bypasses organisation invitations); allowed only for server-side callers
 *    (setup, the Add user action which also creates the invitation) or when the test-only E2E_ALLOW_HTTP_CREATE_USER=1 is set;
 *  - everything else under /admin/ (notably list-users, which reads the platform-wide table): refused.
 */
const TARGETED = new Set([
  "/admin/set-role",
  "/admin/ban-user",
  "/admin/unban-user",
  "/admin/set-user-password",
  "/admin/remove-user",
  "/admin/update-user",
  "/admin/get-user",
  "/admin/list-user-sessions",
  "/admin/revoke-user-session",
  "/admin/revoke-user-sessions",
  "/admin/impersonate-user",
])
const UNTARGETED_ALLOWED = new Set(["/admin/create-user", "/admin/stop-impersonating", "/admin/has-permission"])

export type AdminGuardInput = {
  path: string
  body?: unknown
  query?: unknown
  callerId: string | null
  callerActiveOrganisationId: string | null
  /** True when the call arrived as an HTTP request to /api/auth (not a server-side auth.api call). */
  viaHttp?: boolean
}

/** Test-only escape hatch: needs the flag AND an isolated profile (MIS_ENVIRONMENT is set only by scripts/with-env.mjs; env:check rejects both in production). */
function httpCreateUserAllowedForTests(): boolean {
  return process.env.E2E_ALLOW_HTTP_CREATE_USER === "1" && (process.env.MIS_ENVIRONMENT === "e2e" || process.env.MIS_ENVIRONMENT === "pg")
}

export class AdminGuardError extends Error {
  constructor(
    public status: 400 | 401 | 403,
    message: string,
  ) {
    super(message)
    this.name = "AdminGuardError"
  }
}

/**
 * The user the endpoint itself will act on, read from the same single place Better Auth reads it. It turns any value into text
 * (["id"] becomes "id"), so anything that is not already plain text is refused instead of looking for an id somewhere else.
 */
function targetUserId(input: AdminGuardInput, path: string): string | null {
  const from = (path === "/admin/get-user" ? input.query : input.body) as Record<string, unknown> | null | undefined
  const id = path === "/admin/get-user" ? from?.id : from?.userId
  return typeof id === "string" && id !== "" && id === id.trim() ? id : null
}

export type MembershipCheck = (userId: string, organisationId: string) => Promise<boolean>

export async function isMemberOfOrganisation(userId: string, organisationId: string): Promise<boolean> {
  const res = await getDb().execute(sql`SELECT public.app_is_org_member(${userId}, ${organisationId}::uuid) AS ok`)
  const rows = Array.isArray(res) ? (res as unknown as { ok: boolean }[]) : ((res as unknown as { rows?: { ok: boolean }[] }).rows ?? [])
  return rows[0]?.ok === true
}

/** Throws AdminGuardError when the call must not proceed. Paths outside /admin/ are ignored. */
export async function assertAdminCallAllowed(input: AdminGuardInput, isMember: MembershipCheck = isMemberOfOrganisation): Promise<void> {
  const path = input.path.replace(/\/+$/, "")
  if (!path.startsWith("/admin/")) return
  if (path === "/admin/create-user" && input.viaHttp && !httpCreateUserAllowedForTests()) {
    throw new AdminGuardError(403, "Users join an organisation through an invitation. Use the invitation workflow.")
  }
  if (UNTARGETED_ALLOWED.has(path)) return
  if (!TARGETED.has(path)) throw new AdminGuardError(403, "This administrative endpoint is not available.")
  if (!input.callerId) throw new AdminGuardError(401, "Sign in and try again.")
  const target = targetUserId(input, path)
  if (!target) throw new AdminGuardError(400, "A user is required.")
  // The caller's active organisation is the only boundary. If it is unknown, fail closed.
  const orgId = input.callerActiveOrganisationId
  if (!orgId) throw new AdminGuardError(403, "You can only manage people in your own organisation.")
  const callerInOrg = await isMember(input.callerId, orgId)
  const targetInOrg = target === input.callerId ? callerInOrg : await isMember(target, orgId)
  if (!callerInOrg || !targetInOrg) throw new AdminGuardError(403, "You can only manage people in your own organisation.")
}
