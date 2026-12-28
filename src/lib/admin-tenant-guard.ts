import "server-only"
import { and, eq, sql } from "drizzle-orm"
import { rowsOf } from "@/db/rows"
import { serverEnv } from "@/config/server"
import { getDb } from "@/db"
import { organisationMembers, user } from "@/db/schema"
import { isPreviewEmail } from "@/lib/demo-roles"
import { withOrganisationContext } from "@/lib/organisation-context"

/**
 * Better Auth's admin plugin authorises by the GLOBAL user.role only. Left alone, an administrator of organisation A could call
 * /api/auth/admin/* (or the same server API) with another tenant's user id and change that person's role, password or ban state,
 * list every user of the platform, or impersonate them. This guard runs before every admin-plugin endpoint (see src/lib/auth.ts).
 *  - endpoints that act on one user: allowed only when the target belongs to the caller's verified active organisation, the caller is
 *    owner/administrator THERE (the account role may come from another company), only an owner acts on an owner, and the target belongs
 *    to no other organisation: a password, ban or address counts for the whole account, so for every company the person works in;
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
  /** The caller's role in that organisation. */
  callerOrgRole: string | null
  /** True when the call arrived as an HTTP request to /api/auth (not a server-side auth.api call). */
  viaHttp?: boolean
}

/** Test-only escape hatch: needs the flag AND an isolated profile (MIS_ENVIRONMENT is set only by scripts/with-env.mjs; env:check rejects both in production). */
function httpCreateUserAllowedForTests(): boolean {
  return serverEnv.E2E_ALLOW_HTTP_CREATE_USER === "1" && (serverEnv.MIS_ENVIRONMENT === "e2e" || serverEnv.MIS_ENVIRONMENT === "pg")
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
  const rows = rowsOf<{ ok: boolean }>(res)
  return rows[0]?.ok === true
}

export type TargetFacts = { role: string | null; email: string | null; organisations: number }
export type TargetLookup = (targetId: string, organisationId: string, callerId: string) => Promise<TargetFacts>

/**
 * The target's role in the caller's organisation, their address, and how many active organisations their account opens. The runtime role
 * may only read the caller's own membership row (RLS), so the list function of the Team page answers; it answers owners/administrators
 * only. The direct read is for the local database, where that function has no verified identity and returns nothing.
 */
async function targetFacts(targetId: string, organisationId: string, callerId: string): Promise<TargetFacts> {
  return withOrganisationContext(callerId, organisationId, async (tx) => {
    type Row = { role: string; email: string }
    const [listed] = rowsOf<Row>(
      await tx.execute(
        sql`SELECT member_role AS role, member_email AS email FROM public.app_list_organisation_members(${organisationId}::uuid, NULL) WHERE user_id = ${targetId}`,
      ),
    )
    const [row] = listed
      ? [listed]
      : await tx
          .select({ role: organisationMembers.role, email: user.email })
          .from(organisationMembers)
          .innerJoin(user, eq(user.id, organisationMembers.userId))
          .where(and(eq(organisationMembers.organisationId, organisationId), eq(organisationMembers.userId, targetId)))
    const [count] = rowsOf<{ n: number }>(await tx.execute(sql`SELECT public.app_member_organisation_count(${targetId}) AS n`))
    return { role: row?.role ?? null, email: row?.email ?? null, organisations: Number(count?.n ?? 0) }
  })
}

/** Throws AdminGuardError when the call must not proceed. Paths outside /admin/ are ignored. */
export async function assertAdminCallAllowed(
  input: AdminGuardInput,
  isMember: MembershipCheck = isMemberOfOrganisation,
  lookup: TargetLookup = targetFacts,
): Promise<void> {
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
  if (input.callerOrgRole !== "owner" && input.callerOrgRole !== "admin")
    throw new AdminGuardError(403, "Only an owner or administrator of this organisation can do this.")
  // "View as role" accounts are left out of the team list and the seats: nobody may be given such an address.
  const data = path === "/admin/update-user" ? ((input.body as { data?: Record<string, unknown> | null }).data ?? {}) : {}
  // The address is the sign-in and is never checked, and some addresses carry rights by themselves (reserved-emails.ts).
  if ("email" in data || "emailVerified" in data) throw new AdminGuardError(400, "An email address cannot be changed here.")
  // Your own password is changed with the current one, or an unlocked screen would be enough to take the account.
  if (path === "/admin/set-user-password" && target === input.callerId)
    throw new AdminGuardError(403, "Change your own password under Account → Security.")
  if (target === input.callerId) return
  const { role, email, organisations } = await lookup(target, orgId, input.callerId)
  // Nor may such an account get a password: whoever set it could come back after leaving the company.
  if (!role || !email || isPreviewEmail(email)) throw new AdminGuardError(403, "You can only manage people in your own organisation.")
  if (role === "owner" && input.callerOrgRole !== "owner")
    throw new AdminGuardError(403, "Only an organisation owner can do this for another owner.")
  if (organisations > 1)
    throw new AdminGuardError(403, "This person also belongs to another organisation. They can use “Forgot password” on the sign-in page.")
}
