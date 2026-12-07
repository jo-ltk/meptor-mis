/**
 * Platform-level administration helpers.
 *
 * Platform admin privileges are strictly separated from organisation roles:
 * an organisation `owner` or `admin` is NEVER automatically a platform admin.
 *
 * Privileged cross-organisation reads/updates run through narrow SECURITY DEFINER DB functions
 * (0029) which independently verify the signed identity and platform_admins membership.
 */
import "server-only"
import { sql, desc, eq } from "drizzle-orm"
import { getDb, databaseKind } from "@/db"
import { getUserDb, hasVerifiedContext, withUserContext } from "@/db/rls"
import { organisationMembers, organisations } from "@/db/schema"
import { audit } from "@/lib/audit"
import { getCurrentUser, getRequestUser, PermissionError, SessionEndedError, type CurrentUser } from "@/lib/session"
import type { Tx } from "@/db"

type PlatformRow = Record<string, unknown>
type PlatformData = {
  status_counts?: Record<string, number>
  mrr_paise?: number | string
  arr_paise_yearly?: number | string
  total_orgs?: number | string
  paid_active?: number | string
  free_count?: number | string
  trial_count?: number | string
  past_due_count?: number | string
  cancelled_count?: number | string
  recent_events?: unknown[]
  recent_payments?: unknown[]
  failed_payments?: unknown[]
}

export function isPlatformAdmin(user: Pick<CurrentUser, "role" | "email"> | null | undefined): boolean {
  if (!user) return false
  if (user.role !== "admin") return false
  const allowlist = process.env.PLATFORM_ADMIN_EMAILS?.split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
  if (allowlist && allowlist.length > 0) return allowlist.includes(user.email.toLowerCase())
  // P9.2 / A-05: production requires a non-empty allowlist; do not fall back to any role=admin.
  if (process.env.NODE_ENV === "production") return false
  return true
}

export async function requirePlatformAdmin(): Promise<CurrentUser> {
  const user = getRequestUser() ?? (await getCurrentUser())
  if (!user) throw new SessionEndedError()
  if (!isPlatformAdmin(user)) {
    throw new PermissionError("Platform administrator access is required.")
  }
  // Server-side gate passed (role + PLATFORM_ADMIN_EMAILS). Record verified identity in DB for
  // the SECURITY DEFINER platform functions (DB verifies signed identity + DB admin role + membership).
  try {
    await withUserContext(user.id, async (tx) => {
      await tx.execute(sql`select public.app_platform_admin_ensure_self()`)
    })
  } catch {
    // Do not block if DB identity plumbing is unavailable; the DB functions still enforce their own checks.
  }
  return user
}

export type PlatformOrganisationSummary = {
  id: string
  name: string
  slug: string
  status: string
  plan: string
  memberCount: number
  createdAt: Date
}

async function runPlatform(adminUserId: string, q: ReturnType<typeof sql>): Promise<PlatformRow[]> {
  const exec = async (tx: Tx) => (await tx.execute(q)) as unknown as PlatformRow[]
  if (hasVerifiedContext()) return exec(getUserDb())
  return withUserContext(adminUserId, async (tx) => exec(tx))
}

export async function listPlatformOrganisations(adminUserId: string): Promise<PlatformOrganisationSummary[]> {
  if (databaseKind() === "pglite") {
    const rows = await getDb().select({ id: organisations.id, name: organisations.name, slug: organisations.slug, status: organisations.status, plan: organisations.plan, memberCount: sql<number>`count(${organisationMembers.id})::int`, createdAt: organisations.createdAt }).from(organisations).leftJoin(organisationMembers, eq(organisations.id, organisationMembers.organisationId)).groupBy(organisations.id).orderBy(desc(organisations.createdAt))
    return rows
  }
  const rows = await runPlatform(adminUserId, sql`select * from public.app_platform_list_organisations()`)
  return rows.map((r) => ({ id: String(r.id), name: String(r.name), slug: String(r.slug), status: String(r.status), plan: String(r.plan), memberCount: Number(r.member_count ?? 0), createdAt: new Date(String(r.created_at)) }))
}

export async function updatePlatformOrganisationStatus(input: {
  adminUser: CurrentUser
  organisationId: string
  status: "active" | "suspended"
}): Promise<{ id: string; status: string }> {
  if (databaseKind() === "pglite") {
    const [updated] = await getDb().update(organisations).set({ status: input.status, updatedAt: new Date() }).where(eq(organisations.id, input.organisationId)).returning({ id: organisations.id, status: organisations.status })
    if (!updated) throw new Error("Organisation not found.")
    await audit({ userId: input.adminUser.id, userEmail: input.adminUser.email, organisationId: updated.id, action: "platform.organisation_status_changed", entity: "organisation", entityId: updated.id, details: { status: input.status } }).catch(() => {})
    return updated
  }
  const rows = await runPlatform(input.adminUser.id, sql`select * from public.app_platform_set_organisation_status(${input.organisationId}::uuid, ${input.status})`)
  const row = rows[0]
  if (!row) throw new Error("Organisation not found.")
  return { id: String(row.id), status: String(row.status) }
}

export async function getPlatformBillingOverview(adminUserId: string) {
  const rows = await runPlatform(adminUserId, sql`select public.app_platform_billing_overview() as data`)
  return (rows[0]?.data ?? {}) as PlatformData
}

export async function listPlatformSubscriptions(adminUserId: string, input: { status?: string | null; plan?: string | null; search?: string | null }) {
  return runPlatform(adminUserId, sql`select * from public.app_platform_list_subscriptions(${input.status ?? null}, ${input.plan ?? null}, ${input.search ?? null})`)
}

export async function listPlatformInvoices(adminUserId: string, input: { status?: string | null; search?: string | null }) {
  return runPlatform(adminUserId, sql`select * from public.app_platform_list_invoices(${input.status ?? null}, ${input.search ?? null})`)
}
