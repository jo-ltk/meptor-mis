/**
 * The per-request organisation facts every dashboard page needs — settings, module switches, licence,
 * onboarding state, branding, data mode, the organisation switcher list and the user's dashboard
 * arrangement — in ONE statement inside ONE verified transaction.
 *
 * Why: production pool max is 1 per instance (session pooler; transaction pooler is unsafe for this
 * runtime, see src/db/index.ts), so statements serialise on one socket and Promise.all cannot hide
 * them. Each of these facts used to open its own RLS transaction (BEGIN, set_config, query, COMMIT =
 * 4 sequential round trips): modules, licence, onboarding, branding, demo banner and the organisation
 * list alone cost ~24 statements before the page's own data, on every navigation and every sidebar
 * prefetch render. They all read the same organisation's settings/licence/membership rows, so they are
 * now one json-aggregated statement, shared across the render passes of one read-only request
 * (request-memo.ts), plus the bounded cross-request render cache below.
 *
 * Deadlock rule: a caller already inside a verified transaction runs the statement on THAT transaction
 * (cached per transaction) and never awaits a bundle promise another caller started on a different
 * transaction — that other transaction may be queued behind this one for the single pooled socket, so
 * awaiting it from inside would stall until the idle-in-transaction timeout. The duplicate statement
 * in that race is the cheaper outcome.
 *
 * Cross-request cache (server-busy fix): concurrent/rapid read-only renders for the same user+org
 * (hover-prefetch then click, layout+page passes of back-to-back navigations, the notification poll
 * landing mid-navigation) share ONE bundle read for ORG_RENDER_CACHE_TTL_MS instead of each opening
 * its own RLS transaction on the single pooled socket. Safety bounds, deliberately narrow:
 * - Only when requestScope() is non-null, i.e. the proxy marked this a GET that is not a server
 *   action. Server actions and mutating routes have no scope and ALWAYS read afresh, so the licence
 *   write gate, module checks on writes and every mutation see current data (no stale permission
 *   on anything that changes data). Role/membership themselves are never cached here — session.ts
 *   re-resolves them per request; this bundle only carries settings/module/licence/branding facts.
 * - The one bounded staleness is a read-only GET render for at most the TTL after an admin switches
 *   a module/licence/branding: it may render with the just-changed fact for ≤2 s. Tenant isolation
 *   is unaffected (RLS + fresh membership/role still gate every row).
 * - Inside a verified transaction only an already-SETTLED cached value is served (never await
 *   another transaction's in-flight read — deadlock rule above); otherwise the statement runs on
 *   the caller's transaction exactly as before.
 * - Keyed by validated userId+organisationId, bounded size, failures never cached.
 */
import "server-only"
import { sql } from "drizzle-orm"
import type { Tx } from "@/db"
import { getCurrentOrgId, getUserDb, hasVerifiedContext, withUserContext } from "@/db/rls"
import { normaliseBranding, type Branding } from "@/lib/branding/model"
import { DEFAULT_SETTINGS, type AppSettings } from "@/lib/config/defaults"
import { normaliseDashboard, type DashboardConfig } from "@/lib/dashboard/registry"
import { toRecord, type LicenceRecord } from "@/lib/licence/service"
import { normaliseModules, type ModulesConfig } from "@/lib/modules/config"
import { normaliseOnboarding, type OnboardingState } from "@/lib/onboarding/model"
import { requestMemo, requestMemoSeed, requestScope } from "@/lib/request-memo"
import { settingsFromRows } from "@/lib/settings"

export type OrgListEntry = { organisationId: string; slug: string; name: string; role: string; isDefault: boolean }

export type OrgRenderContext = {
  settings: AppSettings
  modules: ModulesConfig
  licence: LicenceRecord | null
  onboarding: OnboardingState
  branding: Branding
  dataMode: "live" | "demo"
  organisations: OrgListEntry[]
  /** The user's own dashboard arrangement, or null when they follow the organisation default. */
  dashboardPrefs: DashboardConfig | null
  /** Migration 0056 (BD archived_at columns) applied? Lets the income page pick its bd_payments filter without a probe statement. */
  bdArchiveColumnsReady: boolean
}

type BundleRow = {
  settings: { key: string; value: unknown }[] | null
  licence: Record<string, unknown> | null
  organisations: OrgListEntry[] | null
  dashboardPrefs: unknown
  bdArchiveColumnsReady: boolean
}

const SETTING_KEYS = Object.keys(DEFAULT_SETTINGS)

async function readBundle(tx: Tx, userId: string, organisationId: string): Promise<OrgRenderContext> {
  const res = await tx.execute(sql`
    SELECT
      (SELECT coalesce(json_agg(t), '[]'::json) FROM (
        SELECT key, value FROM settings
        WHERE organisation_id = ${organisationId}::uuid
          AND key IN (${sql.join(
            SETTING_KEYS.map((k) => sql`${k}`),
            sql`, `,
          )})
      ) t) AS settings,
      (SELECT row_to_json(t) FROM (
        SELECT id, organisation_id AS "organisationId", licence_ref AS "licenceRef", source,
               customer_name AS "customerName", edition, status, features, max_users AS "maxUsers",
               issued_at AS "issuedAt", activated_at AS "activatedAt", expires_at AS "expiresAt",
               revoked_at AS "revokedAt", revoked_reason AS "revokedReason"
        FROM organisation_licences WHERE organisation_id = ${organisationId}::uuid LIMIT 1
      ) t) AS licence,
      (SELECT coalesce(json_agg(t), '[]'::json) FROM (
        SELECT o.id AS "organisationId", o.slug, o.name, m.role, m.is_default AS "isDefault"
        FROM organisation_members m
        JOIN organisations o ON o.id = m.organisation_id
        WHERE m.user_id = ${userId} AND o.status = 'active'
      ) t) AS organisations,
      (SELECT config FROM dashboard_preferences
        WHERE organisation_id = ${organisationId}::uuid AND user_id = ${userId}) AS "dashboardPrefs",
      EXISTS (
        SELECT 1 FROM pg_attribute a
        JOIN pg_class c ON c.oid = a.attrelid
        JOIN pg_namespace ns ON ns.oid = c.relnamespace
        WHERE ns.nspname = 'public' AND c.relname = 'bd_payments' AND a.attname = 'archived_at' AND NOT a.attisdropped
      ) AS "bdArchiveColumnsReady"
  `)
  const row = (Array.isArray(res) ? res[0] : (res as { rows: unknown[] }).rows[0]) as BundleRow
  const settings = settingsFromRows(row.settings ?? [])
  // row_to_json hands timestamps back as ISO strings; toRecord/effectiveStatus compare them as Dates.
  const licenceRow = row.licence
    ? {
        ...row.licence,
        issuedAt: row.licence.issuedAt ? new Date(row.licence.issuedAt as string) : row.licence.issuedAt,
        activatedAt: row.licence.activatedAt ? new Date(row.licence.activatedAt as string) : null,
        expiresAt: row.licence.expiresAt ? new Date(row.licence.expiresAt as string) : null,
        revokedAt: row.licence.revokedAt ? new Date(row.licence.revokedAt as string) : null,
      }
    : null
  const organisations = [...(row.organisations ?? [])].sort(
    (a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name),
  )
  return {
    settings,
    // Same normalisers the single-purpose readers use (readModules/readOnboarding/getBranding), applied
    // to the same stored rows; absent rows merge to the defaults in settingsFromRows first.
    modules: normaliseModules(settings.modules),
    licence: licenceRow ? toRecord(licenceRow as Parameters<typeof toRecord>[0]) : null,
    onboarding: normaliseOnboarding(settings.onboarding),
    branding: normaliseBranding(settings.branding),
    dataMode: settings.dataMode === "demo" ? "demo" : "live",
    organisations,
    dashboardPrefs: row.dashboardPrefs ? normaliseDashboard(row.dashboardPrefs) : null,
    bdArchiveColumnsReady: row.bdArchiveColumnsReady === true,
  }
}

/** One bundle per open transaction, so module + licence + onboarding checks inside one action share the statement. */
const perTransaction = new WeakMap<object, Promise<OrgRenderContext>>()

/** How long a read-only render may reuse another render's bundle (see header). Exported for tests. */
export const ORG_RENDER_CACHE_TTL_MS = 2_000
const ORG_RENDER_CACHE_MAX = 128

type CacheEntry = { promise: Promise<OrgRenderContext>; value: OrgRenderContext | null; expiresAt: number }
const renderCache = new Map<string, CacheEntry>()

/** Test/ops hook: drop every cross-request bundle (per-request memo and per-transaction reads are unaffected). */
export function clearOrgRenderContextCache(): void {
  renderCache.clear()
}

function cacheKey(userId: string, organisationId: string) {
  return `${userId}\n${organisationId}`
}

/** Settled, unexpired bundle for this user+org, or null. Never returns an in-flight promise. */
function settledBundle(userId: string, organisationId: string): OrgRenderContext | null {
  const key = cacheKey(userId, organisationId)
  const entry = renderCache.get(key)
  if (!entry) return null
  if (entry.expiresAt <= Date.now()) {
    renderCache.delete(key)
    return null
  }
  return entry.value
}

/**
 * Single-flight bundle read for read-only renders: the first caller opens the RLS transaction,
 * concurrent and ≤TTL callers for the same user+org share its promise/result.
 */
function cachedBundle(userId: string, organisationId: string): Promise<OrgRenderContext> {
  const key = cacheKey(userId, organisationId)
  const now = Date.now()
  const existing = renderCache.get(key)
  if (existing && existing.expiresAt > now) return existing.promise
  if (existing) renderCache.delete(key)
  const entry: CacheEntry = {
    // Placeholder replaced below before the entry can be observed by another caller.
    promise: Promise.resolve(null as unknown as OrgRenderContext),
    value: null,
    expiresAt: now + ORG_RENDER_CACHE_TTL_MS,
  }
  entry.promise = withUserContext(userId, organisationId, (tx) => readBundle(tx, userId, organisationId)).then(
    (value) => {
      entry.value = value
      // TTL runs from completion, so a slow read does not hand out an already-expired value.
      entry.expiresAt = Date.now() + ORG_RENDER_CACHE_TTL_MS
      return value
    },
    (error: unknown) => {
      if (renderCache.get(key) === entry) renderCache.delete(key)
      throw error
    },
  )
  renderCache.set(key, entry)
  // Bound memory on a long-lived warm instance: evict oldest first (Map keeps insertion order).
  while (renderCache.size > ORG_RENDER_CACHE_MAX) {
    const oldest = renderCache.keys().next().value
    if (oldest === undefined) break
    renderCache.delete(oldest)
  }
  return entry.promise
}

/**
 * The bundle for a verified membership. `organisationId` must already be validated (resolveActiveOrganisation
 * or the current transaction's organisation) — this never trusts a client-supplied id on its own: the read
 * runs under the signed identity token and row-level security either way.
 */
export async function orgRenderContext(userId: string, organisationId: string): Promise<OrgRenderContext> {
  if (hasVerifiedContext()) {
    // Inside a transaction (page data load, server action): run on it, never await another transaction's
    // bundle (see the deadlock rule above). A mismatched organisation keeps withUserContext's conflict error.
    const currentOrg = getCurrentOrgId()
    if (currentOrg !== null && currentOrg !== organisationId)
      throw new Error("Database organisation context conflict.")
    const tx = getUserDb()
    const existing = perTransaction.get(tx)
    if (existing) return existing
    // Read-only render only: an already-settled bundle from a render moments ago saves the duplicate
    // statement on this transaction. Mutations (no request scope) and in-flight reads never take this path.
    if (await requestScope()) {
      const raced = perTransaction.get(tx)
      if (raced) return raced
      const settled = settledBundle(userId, organisationId)
      if (settled) {
        const p = Promise.resolve(settled)
        perTransaction.set(tx, p)
        void requestMemoSeed("org-render-context", [userId, organisationId], p).catch(() => {})
        return p
      }
    }
    const p = readBundle(tx, userId, organisationId)
    perTransaction.set(tx, p)
    p.catch(() => perTransaction.delete(tx))
    // Later layout callers in this read-only request reuse it instead of opening their own transaction.
    void requestMemoSeed("org-render-context", [userId, organisationId], p).catch(() => {})
    return p
  }
  return requestMemo("org-render-context", [userId, organisationId], async () => {
    // Cross-request sharing only for proxy-marked read-only GET renders; actions/mutations read afresh.
    if (await requestScope()) return cachedBundle(userId, organisationId)
    return withUserContext(userId, organisationId, (tx) => readBundle(tx, userId, organisationId))
  })
}
