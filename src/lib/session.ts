/**
 * Data Access Layer for the signed-in user. Every page, server action and route handler that
 * touches MIS data calls one of these – the sidebar hiding items is NOT the security boundary.
 */
import "server-only"
import { cache } from "react"
import { AsyncLocalStorage } from "node:async_hooks"
import { headers } from "next/headers"
import { notFound, redirect } from "next/navigation"
import { serverEnv } from "@/config/server"
import { eq } from "drizzle-orm"
import { firstAnswer, getAuthDb } from "@/db"
import { user as userTable } from "@/db/schema"
import { ensureDatabase } from "@/db/bootstrap"
import { ensureIdentityKeyProvisioned } from "@/db/rls"
import { getAuth } from "@/lib/auth"
import { REQUEST_ID_HEADER } from "@/lib/request-id"
import { can, isRole, type Permission, type Role } from "@/lib/permissions"
import { ensureUserOrganisation, resolveActiveOrganisation, resolveActiveOrganisationForRender } from "@/lib/organisation-context"
import { withTransientDbRetry } from "@/lib/db-retry"
import { orgRenderContext } from "@/lib/org-render-context"
import { requestScope } from "@/lib/request-memo"
import { answerLimit } from "@/lib/save-deadline"
import { appRoleForOrgRole, isOrgRole, type OrgRole } from "@/lib/organisation-roles"
import { TWO_FACTOR_ENROLMENT_PATH, TWO_FACTOR_REQUIRED_MESSAGE } from "@/lib/two-factor-enrolment"
import { twoFactorEnrolmentRequired } from "@/lib/two-factor-enrolment-server"
import { isModuleEnabledFor, isPartEnabledFor } from "@/lib/modules/access"
import { LICENCE_WRITE_PERMISSIONS } from "@/lib/licence/model"
import { LICENCE_INACTIVE_MESSAGE, licenceAccessFor } from "@/lib/licence/enforcement"
import { onVercel } from "@/lib/hosting"
import { LicenceError, PermissionError } from "@/lib/errors"
import { hasOwnWork, MY_DAY_PATH } from "@/lib/nav"
import { MODULES, PARTS, moduleForLeadType, moduleForPermission, partForLeadType, type ModuleId, type PartId } from "@/lib/modules/registry"

/** impersonatedBy: id of the administrator who started this session as a demo role preview (null for a normal sign-in). */
export type CurrentUser = {
  id: string
  name: string
  email: string
  role: Role
  twoFactorEnabled: boolean
  impersonatedBy: string | null
  activeOrganisationId?: string | null
  sessionId?: string | null
  /** The platform-wide account role (user.role), unaffected by the role held in an organisation. */ platformRole?: Role
  /** Role in the ACTIVE organisation (organisation_members.role), or null with no membership / in a role preview. Owner and admin are distinct here even though both map to the app `admin` role; forced two-step enrolment keys off this. */ orgRole?: OrgRole | null
}
const requestUser = new AsyncLocalStorage<CurrentUser>()

export function withRequestUser<T>(user: CurrentUser, fn: () => Promise<T>): Promise<T> {
  return requestUser.run(user, fn)
}

export function getRequestUser(): CurrentUser | undefined {
  return requestUser.getStore()
}

export { PermissionError, LicenceError }

/** The organisation has switched this module off. A forbidden answer for actions and APIs; pages answer 404 instead. */
export class ModuleDisabledError extends PermissionError {
  constructor(id: ModuleId) {
    super(`${MODULES[id].name} is turned off for your organisation.`)
    this.name = "ModuleDisabledError"
  }
}

/** The organisation has switched off this part of a module (for example Employers). Same answer as a switched-off module. */
export class PartDisabledError extends PermissionError {
  constructor(id: PartId) {
    super(`${PARTS[id].name} is turned off for your organisation.`)
    this.name = "PartDisabledError"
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
 * In-flight session lookups for read-only renders, keyed by the cookie header. Concurrent renders
 * carrying the SAME session cookie (hover-prefetch + click, notification poll mid-navigation, two
 * tabs) share one lookup instead of each queueing auth+membership queries on the single pooled
 * socket. This is coalescing, not caching: the entry is dropped the moment the lookup settles, so
 * role/banned/2FA/membership are still resolved afresh for every later request — no stale
 * permission, no revocation window. Server actions/mutations (next-action, or no proxy render id)
 * never join or register here; they always look up afresh. Bounded so a burst cannot grow it.
 */
const inFlightRenders = new Map<string, Promise<CurrentUser | null>>()
const LOOKUPS_MAX = 256
const IN_FLIGHT_MAX = 128

function boundMap<V>(map: Map<string, V>, max: number) {
  while (map.size > max) {
    const oldest = map.keys().next().value
    if (oldest === undefined) break
    map.delete(oldest)
  }
}

/**
 * React cache() did not dedupe across the layout and page render passes: each request looked the session up twice, and every
 * lookup is two sequential round trips (~190 ms each from Vercel to Supabase). Memoise per request instead. The key is the
 * platform request id plus the cookie header, so it can never be shared between requests or users; the entry is dropped after 10 s.
 */
export const getCurrentUser = cache(async function getCurrentUser(): Promise<CurrentUser | null> {
  const hdrs = await headers()
  // Vercel request id (as before), else the proxy's render id, which exists only on a GET that is not a server action.
  const renderId = hdrs.has("next-action") ? null : hdrs.get(REQUEST_ID_HEADER)
  const rid = (onVercel(serverEnv) ? hdrs.get("x-vercel-id") : null) ?? renderId
  // Page-load reads retry transient pool failures too (not just saves): a full session pool during
  // render used to crash the whole page ("Something went wrong") instead of waiting a moment.
  // Two retries (not the save path's three): a render that still cannot get a socket should fail
  // fast and free the queue instead of adding a fourth connect attempt to a saturated pool.
  const lookup = () => withTransientDbRetry(() => lookupUser(hdrs), "session-lookup", [300, 900])
  if (!rid) return lookup()
  const cookie = hdrs.get("cookie") ?? ""
  const key = `${rid}|${cookie}`
  let p = lookups.get(key)
  if (!p) {
    // Read-only render with a session cookie: join an identical lookup already in flight.
    if (renderId && cookie) p = inFlightRenders.get(cookie)
    if (!p) {
      p = lookup()
      if (renderId && cookie) {
        inFlightRenders.set(cookie, p)
        boundMap(inFlightRenders, IN_FLIGHT_MAX)
        const done = () => {
          if (inFlightRenders.get(cookie) === p) inFlightRenders.delete(cookie)
        }
        p.then(done, done)
      }
    }
    lookups.set(key, p)
    boundMap(lookups, LOOKUPS_MAX)
    // A failed lookup is not remembered for 10 s: the next component/request tries again.
    p.catch(() => lookups.delete(key))
    setTimeout(() => lookups.delete(key), 10_000).unref?.()
  }
  return p
})

/** Is this person still an owner or administrator of the organisation, with a working account? */
async function mayPreview(userId: string, organisationId: string): Promise<boolean> {
  const [account] = await getAuthDb().select({ banned: userTable.banned }).from(userTable).where(eq(userTable.id, userId))
  if (!account || account.banned) return false
  const membership = await resolveActiveOrganisation(userId, organisationId)
  return membership?.organisationId === organisationId && (membership.role === "owner" || membership.role === "admin")
}

async function lookupUser(hdrs: Awaited<ReturnType<typeof headers>>): Promise<CurrentUser | null> {
  await ensureDatabase()
  const session = await firstAnswer("auth", () => getAuth().api.getSession({ headers: hdrs }), answerLimit())
  if (!session?.user) return null
  const u = session.user as typeof session.user & { role?: string | null; banned?: boolean | null; twoFactorEnabled?: boolean }
  if (u.banned) return null
  const sess = session.session as { id?: string; impersonatedBy?: string | null; activeOrganisationId?: string | null }
  const impersonatedBy = sess.impersonatedBy ?? null
  let activeOrganisationId = sess.activeOrganisationId ?? null
  const sessionId = sess.id ?? null
  let role: Role = isRole(u.role) ? u.role : "viewer"
  let orgRole: OrgRole | null = null
  // Permissions follow the role in the ACTIVE organisation (organisation_members.role), so changing someone's role in the team page
  // takes effect immediately and a person with different roles in two organisations gets the right one in each. A role-preview
  // (impersonation) session keeps the preview account's own role. With no membership the platform role is the fallback.
  if (impersonatedBy) {
    // A preview lasts only as long as the person who opened it may open one: removed, demoted or deactivated ends it at once.
    const preview = await resolveActiveOrganisation(u.id, activeOrganisationId)
    if (!preview || !(await mayPreview(impersonatedBy, preview.organisationId))) return null
  } else {
    // Repair BEFORE any page/layout lookup caches a null membership: a half-failed signup gets its
    // workspace + owner membership + seed on every dashboard request until membership exists.
    let membership = await resolveActiveOrganisationForRender(u.id, activeOrganisationId)
    // Braces matter: without them ensureUserOrganisation ran on EVERY lookup (its own fresh
    // membership resolve + seed check = extra RLS transactions on the single pooled socket,
    // per navigation/prefetch), not only for the no-membership repair it exists for.
    if (!membership) {
      await ensureIdentityKeyProvisioned().catch(() => false)
      membership = await ensureUserOrganisation({
        id: u.id, email: u.email, name: u.name, sessionId, activeOrganisationId,
      }).catch((e) => {
        console.error("[org] repair failed:", e instanceof Error ? e.name : "UnknownError")
        return null
      })
    }
    if (membership) {
      activeOrganisationId = membership.organisationId
      // Every check and every page needs these: read once here, before a page opens its own transaction. Whoever needs them next tries again.
      if (await requestScope()) await orgRenderContext(u.id, activeOrganisationId).catch(() => null)
      if (isOrgRole(membership.role)) {
        role = appRoleForOrgRole(membership.role)
        orgRole = membership.role
      }
    }
  }
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role,
    twoFactorEnabled: u.twoFactorEnabled === true,
    impersonatedBy,
    activeOrganisationId,
    sessionId,
    platformRole: isRole(u.role) ? u.role : "viewer",
    orgRole,
  }
}

const hasActiveOrganisation = async (user: CurrentUser) =>
  !!(await resolveActiveOrganisationForRender(user.id, user.activeOrganisationId ?? null))

/** A page every signed-in person can open; it asks for no permission itself, so nothing can send them round in circles. */
export const NO_ACCESS_PATH = "/dashboard/no-access"

/**
 * The first page this person can open here, or null when there is none. Roles without report access (Employee) have no dashboard; their
 * page is Business Development, which a recruitment-only company does not have and the proxy sends back to the dashboard.
 */
export async function homePathFor(user: CurrentUser): Promise<string | null> {
  if (can(user.role, "reports:view")) return "/dashboard"
  const [recruitment, bd] = await Promise.all([isModuleEnabledFor(user, "recruitment"), isModuleEnabledFor(user, "business-development")])
  const enabled: ModuleId[] = [...(recruitment ? (["recruitment"] as const) : []), ...(bd ? (["business-development"] as const) : [])]
  return hasOwnWork(user.role, enabled) ? MY_DAY_PATH : null
}

/** For pages: redirect to login when signed out, to a page they can open (with a notice) when not allowed. */
export async function requirePage(permission: Permission = "reports:view"): Promise<CurrentUser> {
  const user = await getCurrentUser()
  if (!user) redirect("/login")
  // The three gates are independent lookups (each a database round trip on a cold request), so they
  // run in parallel; the decisions below still apply in the original order. Sequential gates were a
  // visible slice of the multi-second skeleton on every navigation.
  const owner = moduleForPermission(permission)
  const [hasOrganisation, enrolmentRequired, moduleEnabled] = await Promise.all([
    hasActiveOrganisation(user),
    twoFactorEnrolmentRequired(user),
    owner ? isModuleEnabledFor(user, owner) : Promise.resolve(true),
  ])
  // A signed-in user without an organisation has no tenant data to show: send them to onboarding, never to a crashing page.
  if (!hasOrganisation) redirect("/dashboard/onboarding")
  // Organisation owners/admins must enrol in two-step verification before using the dashboard
  // (src/lib/two-factor-enrolment.ts). The enrolment, onboarding and invitation-accept pages do
  // not call requirePage, so this redirect cannot loop; the dashboard layout applies the same
  // gate to pages that load their data without requirePage.
  if (enrolmentRequired) redirect(TWO_FACTOR_ENROLMENT_PATH)
  if (!can(user.role, permission)) {
    const home = await homePathFor(user)
    redirect(home ? home + "?denied=1" : NO_ACCESS_PATH)
  }
  // Module availability is a second, separate check: a switched-off module is not found, whatever the role may do.
  if (owner && !moduleEnabled) notFound()
  return user
}

/** For pages that belong to a module but are opened with a shared permission (for example lead lists): 404 when the module is off. */
export async function requireModulePage(id: ModuleId): Promise<void> {
  const user = await getCurrentUser()
  if (user && !(await isModuleEnabledFor(user, id))) notFound()
}

/** requirePage for a page that belongs to one part of a module: signed in, allowed by role, and that part switched on (404 otherwise). */
export async function requireAreaPage(part: PartId, permission: Permission = "reports:view"): Promise<CurrentUser> {
  // Start the part lookup alongside requirePage, but let requirePage's redirect win if both fail.
  const partCheck = requirePartPage(part)
  partCheck.catch(() => {})
  const user = await requirePage(permission)
  await partCheck
  return user
}

/** Like requireModulePage for one part of a module (for example Companies): 404 when that part is switched off. */
export async function requirePartPage(id: PartId): Promise<void> {
  const user = await getCurrentUser()
  if (user && !(await isPartEnabledFor(user, id))) notFound()
}

/** For server actions and route handlers: throws PermissionError (never redirects). */
export async function requirePermission(permission: Permission): Promise<CurrentUser> {
  const user = getRequestUser() ?? (await getCurrentUser())
  if (!user) throw new SessionEndedError()
  if (!can(user.role, permission)) throw new PermissionError()
  // Same enrolment gate as requirePage, for server actions and API routes: an unenrolled
  // owner/admin cannot bypass the dashboard redirect by calling the API directly. Enrolment
  // itself goes through Better Auth (/api/auth/*) and sign-out stays available.
  if (await twoFactorEnrolmentRequired(user)) throw new PermissionError(TWO_FACTOR_REQUIRED_MESSAGE)
  const owner = moduleForPermission(permission)
  if (owner && !(await isModuleEnabledFor(user, owner))) throw new ModuleDisabledError(owner)
  // Licence policy: while the licence is not active, anything that changes business data is refused (reading and exporting are not).
  if ((LICENCE_WRITE_PERMISSIONS as readonly string[]).includes(permission)) {
    const access = await licenceAccessFor(user)
    if (!access.writable) throw new LicenceError(LICENCE_INACTIVE_MESSAGE)
  }
  return user
}

/** Same as requireModule for the module that owns a lead type (candidate, employer, hr_service). Unknown types pass: other checks reject them. */
export async function requireLeadTypeModule(leadType: string): Promise<void> {
  const owner = moduleForLeadType(leadType)
  if (owner) await requireModule(owner)
  const part = partForLeadType(leadType)
  if (part) await requirePart(part)
}

/** For server actions and route handlers: throws when a part of a module (Candidates, Employers…) is switched off. */
export async function requirePart(id: PartId): Promise<void> {
  const user = getRequestUser() ?? (await getCurrentUser())
  if (!user) throw new SessionEndedError()
  if (!(await isPartEnabledFor(user, id))) throw new PartDisabledError(id)
}

/** For server actions and route handlers of a module that is opened with a shared permission: throws when the module is off. */
export async function requireModule(id: ModuleId): Promise<void> {
  const user = getRequestUser() ?? (await getCurrentUser())
  if (!user) throw new SessionEndedError()
  if (!(await isModuleEnabledFor(user, id))) throw new ModuleDisabledError(id)
}
