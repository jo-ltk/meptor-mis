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
 * (request-memo.ts: never across requests, users or mutations — module/licence freshness is unchanged).
 *
 * Deadlock rule: a caller already inside a verified transaction runs the statement on THAT transaction
 * (cached per transaction) and never awaits a bundle promise another caller started on a different
 * transaction — that other transaction may be queued behind this one for the single pooled socket, so
 * awaiting it from inside would stall until the idle-in-transaction timeout. The duplicate statement
 * in that race is the cheaper outcome.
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
import { requestMemo, requestMemoSeed } from "@/lib/request-memo"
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

/**
 * The bundle for a verified membership. `organisationId` must already be validated (resolveActiveOrganisation
 * or the current transaction's organisation) — this never trusts a client-supplied id on its own: the read
 * runs under the signed identity token and row-level security either way.
 */
export function orgRenderContext(userId: string, organisationId: string): Promise<OrgRenderContext> {
  if (hasVerifiedContext()) {
    // Inside a transaction (page data load, server action): run on it, never await another transaction's
    // bundle (see the deadlock rule above). A mismatched organisation keeps withUserContext's conflict error.
    const currentOrg = getCurrentOrgId()
    if (currentOrg !== null && currentOrg !== organisationId)
      return Promise.reject(new Error("Database organisation context conflict."))
    const tx = getUserDb()
    let p = perTransaction.get(tx)
    if (!p) {
      p = readBundle(tx, userId, organisationId)
      perTransaction.set(tx, p)
      p.catch(() => perTransaction.delete(tx))
      // Later layout callers in this read-only request reuse it instead of opening their own transaction.
      void requestMemoSeed("org-render-context", [userId, organisationId], p).catch(() => {})
    }
    return p
  }
  return requestMemo("org-render-context", [userId, organisationId], () =>
    withUserContext(userId, organisationId, (tx) => readBundle(tx, userId, organisationId)),
  )
}
