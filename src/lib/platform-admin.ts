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
import { sql, desc, eq, type SQL } from "drizzle-orm"
import { serverEnv } from "@/config/server"
import { getDb, databaseKind } from "@/db"
import { getUserDb, hasVerifiedContext, withUserContext } from "@/db/rls"
import { organisationMembers, organisations } from "@/db/schema"
import { audit } from "@/lib/audit"
import { getCurrentUser, getRequestUser, PermissionError, SessionEndedError, type CurrentUser } from "@/lib/session"
import type { Tx } from "@/db"
import { clampPageSize, decodeCursor, splitCursorPage, type CursorPage } from "@/lib/pagination"
import { twoFactorLoginChallengeEnabled } from "@/lib/two-factor-enrolment"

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

export function isPlatformAdmin(user: Pick<CurrentUser, "role" | "email" | "platformRole"> | null | undefined): boolean {
  if (!user) return false
  // The platform account role, NOT the role held in an organisation: owning or administering a company is not platform authority.
  if ((user.platformRole ?? user.role) !== "admin") return false
  const allowlist = serverEnv.PLATFORM_ADMIN_EMAILS?.split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
  if (allowlist && allowlist.length > 0) return allowlist.includes(user.email.toLowerCase())
  // P9.2 / A-05: production requires a non-empty allowlist; do not fall back to any role=admin.
  if (serverEnv.NODE_ENV === "production") return false
  return true
}

export async function requirePlatformAdmin(): Promise<CurrentUser> {
  const user = getRequestUser() ?? (await getCurrentUser())
  if (!user) throw new SessionEndedError()
  if (!isPlatformAdmin(user)) {
    throw new PermissionError("Platform administrator access is required.")
  }
  // Platform admin is the highest-privilege surface (cross-organisation). In production it requires
  // two-step verification. This gates only the platform panel, never normal staff sign-in: enrol under
  // Account -> Security, then return. Organisation owners/admins are separately forced to enrol
  // before using the dashboard (src/lib/two-factor-enrolment.ts); a platform admin with no
  // owner/admin membership reaches the same enrolment page voluntarily from Account -> Security.
  // Only while the login challenge is on (off by default, owner 2026-12-19): otherwise
  // enrolment is impossible and this would lock the platform panel for everyone.
  if (serverEnv.NODE_ENV === "production" && twoFactorLoginChallengeEnabled() && !user.twoFactorEnabled) {
    throw new PermissionError("Platform administrator access requires two-step verification. Enable it under Account -> Security first.")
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

/** Runs a platform-scoped query for an administrator who has already passed requirePlatformAdmin(). */
export async function runPlatformQuery(adminUserId: string, q: ReturnType<typeof sql>): Promise<Record<string, unknown>[]> {
  return runPlatform(adminUserId, q) as unknown as Promise<Record<string, unknown>[]>
}

async function runPlatform(adminUserId: string, q: ReturnType<typeof sql>): Promise<PlatformRow[]> {
  const exec = async (tx: Tx) => (await tx.execute(q)) as unknown as PlatformRow[]
  if (hasVerifiedContext()) return exec(getUserDb())
  return withUserContext(adminUserId, async (tx) => exec(tx))
}

export async function listPlatformOrganisations(adminUserId: string): Promise<PlatformOrganisationSummary[]> {
  if (databaseKind() === "pglite") {
    const rows = await getDb()
      .select({
        id: organisations.id,
        name: organisations.name,
        slug: organisations.slug,
        status: organisations.status,
        plan: organisations.plan,
        memberCount: sql<number>`count(${organisationMembers.id})::int`,
        createdAt: organisations.createdAt,
      })
      .from(organisations)
      .leftJoin(organisationMembers, eq(organisations.id, organisationMembers.organisationId))
      .groupBy(organisations.id)
      .orderBy(desc(organisations.createdAt))
    return rows
  }
  const rows = await runPlatform(adminUserId, sql`select * from public.app_platform_list_organisations()`)
  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    slug: String(r.slug),
    status: String(r.status),
    plan: String(r.plan),
    memberCount: Number(r.member_count ?? 0),
    createdAt: new Date(String(r.created_at)),
  }))
}

export async function updatePlatformOrganisationStatus(input: {
  adminUser: CurrentUser
  organisationId: string
  status: "active" | "suspended"
}): Promise<{ id: string; status: string }> {
  if (databaseKind() === "pglite") {
    const [updated] = await getDb()
      .update(organisations)
      .set({ status: input.status, updatedAt: new Date() })
      .where(eq(organisations.id, input.organisationId))
      .returning({ id: organisations.id, status: organisations.status })
    if (!updated) throw new Error("Organisation not found.")
    await audit({
      userId: input.adminUser.id,
      userEmail: input.adminUser.email,
      organisationId: updated.id,
      action: "platform.organisation_status_changed",
      entity: "organisation",
      entityId: updated.id,
      details: { status: input.status },
    }).catch(() => {})
    return updated
  }
  const rows = await runPlatform(
    input.adminUser.id,
    sql`select * from public.app_platform_set_organisation_status(${input.organisationId}::uuid, ${input.status})`,
  )
  const row = rows[0]
  if (!row) throw new Error("Organisation not found.")
  return { id: String(row.id), status: String(row.status) }
}

export async function getPlatformBillingOverview(adminUserId: string) {
  const rows = await runPlatform(adminUserId, sql`select public.app_platform_billing_overview() as data`)
  return (rows[0]?.data ?? {}) as PlatformData
}

// ───────────────────────────── paged platform lists
/** A page cursor that was not produced by this API (tampered, truncated or from another list). Routes answer 400. */
export class InvalidCursorError extends Error {
  constructor() {
    super("The page cursor is invalid. Reload the list.")
    this.name = "InvalidCursorError"
  }
}
export type PlatformPageRequest = { cursor?: string | null; limit?: string | number | null }
export const PLATFORM_PAGE_DEFAULT = 50
export const PLATFORM_PAGE_MAX = 100
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
// PostgreSQL timestamptz text (created_at::text), e.g. "2026-12-12 10:15:19.123456+05:30".
const PG_TS_RE = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d{1,6})?([+-]\d{2}(:?\d{2})?|Z)?$/

/** Validated page size + keyset position (created_at, id). Throws InvalidCursorError for a manipulated cursor. */
export function platformKeyset(req: PlatformPageRequest) {
  const pageSize = clampPageSize(req.limit, PLATFORM_PAGE_DEFAULT, PLATFORM_PAGE_MAX)
  if (!req.cursor) return { pageSize, after: null }
  const c = decodeCursor(req.cursor)
  if (!c || !UUID_RE.test(c.id) || !PG_TS_RE.test(c.k)) throw new InvalidCursorError()
  return { pageSize, after: c }
}

/**
 * Newest-first keyset page over a platform list (each SECURITY DEFINER function still verifies the administrator).
 * The cursor carries created_at as PostgreSQL text, so microsecond timestamps never repeat or skip a row.
 */
async function platformPage(adminUserId: string, source: SQL, req: PlatformPageRequest): Promise<CursorPage<PlatformRow>> {
  const { pageSize, after } = platformKeyset(req)
  const where = after ? sql`where (p.created_at, p.id) < (${after.k}::timestamptz, ${after.id}::uuid)` : sql``
  const rows = await runPlatform(
    adminUserId,
    sql`select p.*, p.created_at::text as cursor_key from (${source}) p ${where} order by p.created_at desc, p.id desc limit ${pageSize + 1}`,
  )
  return splitCursorPage(
    rows,
    pageSize,
    (r) => String(r.cursor_key),
    (r) => String(r.id),
  )
}

export async function listPlatformSubscriptions(
  adminUserId: string,
  input: { status?: string | null; plan?: string | null; search?: string | null } & PlatformPageRequest,
) {
  return platformPage(
    adminUserId,
    sql`select * from public.app_platform_list_subscriptions(${input.status || null}, ${input.plan || null}, ${input.search || null})`,
    input,
  )
}

export async function listPlatformInvoices(
  adminUserId: string,
  input: { status?: string | null; search?: string | null } & PlatformPageRequest,
) {
  return platformPage(
    adminUserId,
    sql`select * from public.app_platform_list_invoices(${input.status || null}, ${input.search || null})`,
    input,
  )
}

/** One page of organisations for the platform administration screen (the licence screen still loads the full list). */
export async function listPlatformOrganisationsPage(
  adminUserId: string,
  req: PlatformPageRequest,
): Promise<CursorPage<PlatformOrganisationSummary>> {
  const source =
    databaseKind() === "pglite"
      ? sql`select o.id, o.name, o.slug, o.status, o.plan, (select count(*)::int from organisation_members m where m.organisation_id = o.id) as member_count, o.created_at from organisations o`
      : sql`select * from public.app_platform_list_organisations()`
  const page = databaseKind() === "pglite" ? await pglitePage(source, req) : await platformPage(adminUserId, source, req)
  return {
    ...page,
    rows: page.rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      slug: String(r.slug),
      status: String(r.status),
      plan: String(r.plan),
      memberCount: Number(r.member_count ?? 0),
      createdAt: new Date(String(r.created_at)),
    })),
  }
}

/** Local embedded database only (no SECURITY DEFINER platform functions there): same keyset query on the owner connection. */
async function pglitePage(source: SQL, req: PlatformPageRequest): Promise<CursorPage<PlatformRow>> {
  const { pageSize, after } = platformKeyset(req)
  const where = after ? sql`where (p.created_at, p.id) < (${after.k}::timestamptz, ${after.id}::uuid)` : sql``
  const res = await getDb().execute(
    sql`select p.*, p.created_at::text as cursor_key from (${source}) p ${where} order by p.created_at desc, p.id desc limit ${pageSize + 1}`,
  )
  const rows = (Array.isArray(res) ? res : (res as { rows: PlatformRow[] }).rows) as PlatformRow[]
  return splitCursorPage(
    rows,
    pageSize,
    (r) => String(r.cursor_key),
    (r) => String(r.id),
  )
}
