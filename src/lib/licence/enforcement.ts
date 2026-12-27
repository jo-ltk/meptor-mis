/**
 * The entitlement service: the ONE place that turns an organisation's licence into access decisions. Server only.
 *
 * Three separate checks decide whether someone can use a feature, and they are never merged into one flag:
 *   1. LICENCE    – does the organisation's licence include it?            (this file)
 *   2. MODULE     – has the organisation switched the module on?           (src/lib/modules, Phase 2)
 *   3. PERMISSION – does the user's role in the organisation allow it?     (src/lib/permissions, Phase 4)
 *
 * Enforcement is opt-in per deployment (LICENCE_ENFORCEMENT=on). Left off, nothing changes for existing installations and every
 * organisation behaves as fully licensed, so rolling this release out never locks anyone out. When on:
 *   - ACTIVE licence      → exactly the licensed features, read and write, within the user limit.
 *   - any other state or no licence → READ-ONLY: pages, existing data and exports stay available, the licence page stays available to
 *     administrators, but changes to business records and team growth are refused. Nothing is deleted or altered.
 */
import "server-only"
import { cache } from "react"
import { and, count, eq, gt, notLike, sql } from "drizzle-orm"
import { serverEnv } from "@/config/server"
import { PREVIEW_EMAIL_LIKE } from "@/lib/demo-roles"
import { getCurrentOrgId } from "@/db/rls"
import type { DbOrTx } from "@/db"
import * as s from "@/db/schema"
import { LicenceError } from "@/lib/errors"
import { resolveActiveOrganisationMemo } from "@/lib/organisation-context"
import { orgRenderContext } from "@/lib/org-render-context"
import type { ModuleId } from "@/lib/modules/registry"
import { MODULE_IDS } from "@/lib/modules/registry"
import { isDemoLicence } from "@/lib/demo/model"
import { isModuleFeature, isPlanLicence, isWritable, type Edition, type Feature, type LicenceStatus } from "./model"
import type { LicenceRecord } from "./service"

export function licenceEnforced(env: Record<string, string | undefined> = serverEnv): boolean {
  return env.LICENCE_ENFORCEMENT?.trim().toLowerCase() === "on"
}

export type LicenceAccess = {
  enforced: boolean
  status: LicenceStatus | "none"
  edition: Edition | null
  ref: string | null
  /** Licensed features; "all" when enforcement is off or the licence is not active (read-only access to everything). */
  features: readonly Feature[] | "all"
  maxUsers: number | null
  writable: boolean
  /** True for a free demo workspace (decided from the licence row on the server, never from the client). */
  demo: boolean
  /** When the licence lapses (shown in the demo banner); null for none. */
  expiresAt: Date | null
}

/** Pure: how a licence record (or its absence) translates to access. */
export function accessFromRecord(record: LicenceRecord | null, enforced: boolean): LicenceAccess {
  const demo = !!record && isDemoLicence(record)
  const expiresAt = record?.expiresAt ?? null
  if (!enforced)
    return {
      enforced,
      status: record?.status ?? "none",
      edition: record?.edition ?? null,
      ref: record?.ref ?? null,
      features: "all",
      maxUsers: null,
      writable: true,
      demo,
      expiresAt,
    }
  const status = record?.status ?? "none"
  const writable = isWritable(status)
  return {
    enforced,
    status,
    edition: record?.edition ?? null,
    ref: record?.ref ?? null,
    features: writable && record ? record.features : "all",
    maxUsers: writable && record ? record.maxUsers : null,
    writable,
    demo,
    expiresAt,
  }
}

export const hasFeature = (a: LicenceAccess, f: Feature) => a.features === "all" || a.features.includes(f)

/** Modules the licence leaves available (all of them when not restricted). Intersected with the organisation's own module switches. */
export function licensedModules(a: LicenceAccess): ModuleId[] {
  return MODULE_IDS.filter((m) => hasFeature(a, m))
}

type UserRef = { id: string; activeOrganisationId?: string | null }

// Memoised per request like the module lookup; the organisation is the verified membership, never client input.
const lookup = cache(async (userId: string, sessionOrg: string, contextOrg: string): Promise<LicenceAccess> => {
  const enforced = licenceEnforced()
  // A demo workspace is ALWAYS restricted to its demo licence (expiry, user limit, modules), even when the deployment does not
  // enforce licences for customers and even after public sign-up is switched off again: closing sign-up must never upgrade an
  // existing demo workspace to unrestricted access. Non-demo organisations are unchanged when enforcement is off (below).
  const organisationId = contextOrg || (await resolveActiveOrganisationMemo(userId, sessionOrg || null))?.organisationId || null
  if (!organisationId) return accessFromRecord(null, enforced)
  // Shared one-statement bundle with the module/onboarding/branding lookups (org-render-context.ts),
  // per read-only request only; writes (no request memo scope) always read the licence afresh.
  const record = (await orgRenderContext(userId, organisationId)).licence
  if (enforced) return accessFromRecord(record, true)
  // The same for a paid plan: when it ends unpaid, the workspace must not become unrestricted.
  return record && (isDemoLicence(record) || isPlanLicence(record)) ? accessFromRecord(record, true) : accessFromRecord(null, false)
})

export function licenceAccessFor(user: UserRef): Promise<LicenceAccess> {
  return lookup(user.id, user.activeOrganisationId ?? "", getCurrentOrgId() ?? "")
}

export { LicenceError }

export const LICENCE_INACTIVE_MESSAGE =
  "Your organisation's licence is not active, so records are read-only. An administrator can review the licence under Settings → Licence."

export async function requireFeature(user: UserRef, feature: Feature): Promise<void> {
  const a = await licenceAccessFor(user)
  if (!hasFeature(a, feature)) throw new LicenceError("This feature is not included in your organisation's licence.")
  if (!a.writable) throw new LicenceError(LICENCE_INACTIVE_MESSAGE)
}

export type SeatCounts = {
  /** Distinct active members of the organisation (role previews and deactivated sign-ins excluded). */
  active: number
  /** Distinct deactivated (banned) members: listed, but they hold no seat. */
  deactivated: number
  /** Still-valid pending invitations, each reserving a seat. */
  invited: number
  /** Seats in use = active + invited. */
  used: number
}

/**
 * The ONE seat/member count used by the licence page, Team page chips, organisation overview,
 * the setup Team step and enforcement (invite, add member, reactivate).
 * Counted through organisation membership only (the `user` table is platform-wide and is never counted on its own):
 * each person once, role-preview accounts excluded, deactivated people counted separately (they cannot sign in, so hold no seat),
 * and still-valid pending invitations reserve a seat.
 */
export async function countSeats(db: DbOrTx, organisationId: string): Promise<SeatCounts> {
  // Count through the SAME member list the Team page shows (0053 SECURITY DEFINER function).
  // A direct join is RLS-limited to the caller's own membership/user rows in production, so the
  // licence page showed 1 seat while Team showed 5 members. The function verifies the actor is
  // an owner/admin of this organisation; when it returns nothing (non-admin actor, schema behind
  // 0053, tests without verified claims) fall back to the direct join below.
  let listed: { user_id: string; is_banned: boolean | null }[] = []
  try {
    await db.execute(sql`SAVEPOINT count_seats_members`)
    try {
      const res = await db.execute(
        sql`SELECT user_id, is_banned FROM public.app_list_organisation_members(${organisationId}::uuid, ${PREVIEW_EMAIL_LIKE})`,
      )
      listed = (Array.isArray(res) ? res : ((res as { rows?: unknown[] }).rows ?? [])) as typeof listed
      await db.execute(sql`RELEASE SAVEPOINT count_seats_members`)
    } catch {
      await db.execute(sql`ROLLBACK TO SAVEPOINT count_seats_members`)
      await db.execute(sql`RELEASE SAVEPOINT count_seats_members`)
      listed = []
    }
  } catch {
    listed = []
  }
  const distinct = new Map(listed.map((r) => [r.user_id, r.is_banned === true]))
  const [m] = distinct.size
    ? [{ active: [...distinct.values()].filter((b) => !b).length, deactivated: [...distinct.values()].filter(Boolean).length }]
    : await db
        .select({
          active: sql<number>`count(distinct ${s.organisationMembers.userId}) filter (where coalesce(${s.user.banned}, false) = false)`,
          deactivated: sql<number>`count(distinct ${s.organisationMembers.userId}) filter (where coalesce(${s.user.banned}, false) = true)`,
        })
        .from(s.organisationMembers)
        .innerJoin(s.user, eq(s.user.id, s.organisationMembers.userId))
        .where(and(eq(s.organisationMembers.organisationId, organisationId), notLike(s.user.email, PREVIEW_EMAIL_LIKE)))
  const [i] = await db
    .select({ n: count() })
    .from(s.organisationInvitations)
    .where(
      and(
        eq(s.organisationInvitations.organisationId, organisationId),
        eq(s.organisationInvitations.status, "pending"),
        gt(s.organisationInvitations.expiresAt, new Date()),
      ),
    )
  const active = Number(m?.active ?? 0)
  const invited = Number(i?.n ?? 0)
  return { active, deactivated: Number(m?.deactivated ?? 0), invited, used: active + invited }
}

/**
 * Seats in use (countSeats) against the enforced user limit of the organisation's licence.
 * `max` is null when no user limit is enforced.
 */
export async function seatUsage(db: DbOrTx, user: UserRef, organisationId: string): Promise<{ used: number; max: number | null }> {
  const a = await licenceAccessFor(user)
  const { used } = await countSeats(db, organisationId)
  return { used, max: a.enforced ? a.maxUsers : null }
}

/** Refuses growth past the licensed user limit. */
export async function assertSeatAvailable(db: DbOrTx, user: UserRef, organisationId: string): Promise<void> {
  const a = await licenceAccessFor(user)
  if (!a.enforced) return
  if (!a.writable) throw new LicenceError(LICENCE_INACTIVE_MESSAGE)
  if (a.maxUsers === null) return
  const { used } = await seatUsage(db, user, organisationId)
  if (used >= a.maxUsers)
    throw new LicenceError(`Your licence allows ${a.maxUsers} users and they are all in use. Remove someone or upgrade the licence.`)
}

/** Explains a denial in terms of the three separate checks (for the licence page and support), without changing any of them. */
export function explainAccess(input: { licenceIncludes: boolean; moduleEnabled: boolean; permitted: boolean }): {
  allowed: boolean
  deniedBy: "licence" | "module" | "permission" | null
} {
  if (!input.licenceIncludes) return { allowed: false, deniedBy: "licence" }
  if (!input.moduleEnabled) return { allowed: false, deniedBy: "module" }
  if (!input.permitted) return { allowed: false, deniedBy: "permission" }
  return { allowed: true, deniedBy: null }
}

export { isModuleFeature }
