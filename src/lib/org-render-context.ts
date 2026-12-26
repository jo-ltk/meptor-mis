/**
 * The organisation facts every dashboard page needs (settings, module switches, licence, onboarding, branding, data mode, the organisation
 * switcher and the user's dashboard arrangement) in ONE statement, read once per request (request-memo.ts): getCurrentUser reads it as soon
 * as the organisation is known, before any page data. Statements queue for the single connection of the instance, so separate reads add up.
 *
 * Never kept for the next request: a changed licence, module switch or role counts from the next click. Server actions and routes that
 * change data have no request scope and always read afresh.
 *
 * Deadlock rule: inside a transaction this uses a bundle that is already there, or reads on THAT transaction. It never waits for a bundle
 * another caller is reading: that read may be queued behind this transaction for the same connection.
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
import { requestMemo, requestMemoKnown, requestMemoSeed } from "@/lib/request-memo"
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
export async function orgRenderContext(userId: string, organisationId: string): Promise<OrgRenderContext> {
  const memo = ["org-render-context", [userId, organisationId]] as const
  if (!hasVerifiedContext())
    return requestMemo(...memo, () => withUserContext(userId, organisationId, (tx) => readBundle(tx, userId, organisationId)))
  // A mismatched organisation keeps withUserContext's conflict error.
  const currentOrg = getCurrentOrgId()
  if (currentOrg !== null && currentOrg !== organisationId) throw new Error("Database organisation context conflict.")
  const tx = getUserDb()
  if (!perTransaction.has(tx)) {
    const known = await requestMemoKnown<OrgRenderContext>(...memo)
    if (known) return known
  }
  let p = perTransaction.get(tx)
  if (!p) {
    p = readBundle(tx, userId, organisationId)
    perTransaction.set(tx, p)
    p.then(
      (bundle) => requestMemoSeed(...memo, bundle),
      () => perTransaction.delete(tx),
    )
  }
  return p
}
