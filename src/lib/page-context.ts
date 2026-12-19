import "server-only"
import { getDb } from "@/db"
import type { LeadType, Platform } from "@/lib/domain"
import { today as todayFn } from "@/lib/dates"
import { lastImports } from "@/lib/imports/service"
import { can, type Permission } from "@/lib/permissions"
import { rangeFromParams, type Preset, type SearchParams } from "@/lib/period"
import { engineCacheScope, loadEngine } from "@/lib/reporting/load"
import { requirePage } from "@/lib/session"
import { getSettings } from "@/lib/settings"
import { resolveActiveOrganisationForRender, withActiveOrganisationContextForRender } from "@/lib/organisation-context"
import { requestMemo } from "@/lib/request-memo"

/** The engine is large: keep a shared report context only long enough for the second render pass of the same request. */
export const REPORT_CONTEXT_TTL_MS = 5_000

/**
 * Shared loader for report pages: auth check → settings → period → engine → freshness.
 * `leadTypes` / `money: false` load only what the page shows (see `loadEngine`); the figures stay identical.
 */
export async function reportContext(
  searchParams: Promise<SearchParams>,
  opts: { permission?: Permission; fallback?: Preset; platform?: Platform; leadTypes?: readonly LeadType[]; money?: boolean } = {},
) {
  const [user, sp] = await Promise.all([requirePage(opts.permission ?? "reports:view"), searchParams])
  // Settings are RLS-protected: they can only be read inside a verified user + organisation context.
  // The page is rendered in more than one pass per request; the permission check above runs on every pass, the data below is loaded once
  // per read-only request (request-memo.ts: never shared across requests, users or mutations).
  const key = [user.id, user.activeOrganisationId ?? "", JSON.stringify(opts)]
  return requestMemo(
    "report-context",
    key,
    () =>
      withActiveOrganisationContextForRender(user.id, user.activeOrganisationId, async (tx) => {
        // Independent lookups in one round trip (the membership used to wait for settings first).
        // settings.dataMode is the same settings row getDataMode() re-read: one query, not two.
        const [settings, membership] = await Promise.all([
          getSettings(tx),
          resolveActiveOrganisationForRender(user.id, user.activeOrganisationId ?? null),
        ])
        const dataMode = settings.dataMode
        const today = todayFn(settings.timeZone)
        const { preset, range } = rangeFromParams(sp, today, settings.weekStartDay, settings.fyStartMonth, opts.fallback)
        const db = getDb()
        // The history is reused across requests only while its data fingerprint is unchanged (see loadEngine's cacheScope).
        const cacheScope = membership ? engineCacheScope(user.id, membership.organisationId, membership.role, user.role) : undefined
        const [engine, imports] = await Promise.all([
          loadEngine(db, { today, settings, dataMode, platform: opts.platform, leadTypes: opts.leadTypes, money: opts.money, cacheScope }),
          lastImports(db),
        ])
        return {
          user,
          sp,
          settings,
          today,
          preset,
          range,
          engine,
          imports,
          canImport: can(user.role, "imports:manage"),
          canExport: can(user.role, "reports:export"),
          canArchive: can(user.role, "records:archive"),
        }
      }),
    { ttlMs: REPORT_CONTEXT_TTL_MS },
  )
}
