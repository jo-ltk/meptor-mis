import "server-only"
import { getDb } from "@/db"
import type { LeadType, Platform } from "@/lib/domain"
import { today as todayFn } from "@/lib/dates"
import { can, type Permission } from "@/lib/permissions"
import { rangeFromParams, type Preset, type SearchParams } from "@/lib/period"
import { engineCacheScope, loadEngine } from "@/lib/reporting/load"
import { requirePage, type CurrentUser } from "@/lib/session"
import { orgRenderContext } from "@/lib/org-render-context"
import { getSettings } from "@/lib/settings"
import { resolveActiveOrganisationForRender, withActiveOrganisationContextForRender } from "@/lib/organisation-context"
import { requestMemo } from "@/lib/request-memo"

/** The engine is large: keep a shared report context only long enough for the second render pass of the same request. */
export const REPORT_CONTEXT_TTL_MS = 5_000

/** Today in the organisation's time zone, as `reportContext` returns it, for pages whose reader may not open the reports. */
export async function organisationToday(user: CurrentUser) {
  const membership = await resolveActiveOrganisationForRender(user.id, user.activeOrganisationId ?? null)
  return todayFn(membership ? (await orgRenderContext(user.id, membership.organisationId)).settings.timeZone : undefined)
}

/**
 * Shared loader for report pages: auth check → settings → period → engine → freshness.
 * `leadTypes` / `money: false` load only what the page shows (see `loadEngine`); the figures stay identical.
 *
 * Statement count on the single pooled socket (pool max 1): BEGIN, set_config, the shared render
 * bundle (settings + module/licence/branding facts for the layout), the engine fingerprint, the
 * engine batch on a cache miss, COMMIT. Freshness imports ride the engine batch; there is no
 * separate settings or lastImports statement any more.
 */
export async function reportContext(
  searchParams: Promise<SearchParams>,
  opts: { permission?: Permission; fallback?: Preset; platform?: Platform; leadTypes?: readonly LeadType[]; money?: boolean } = {},
) {
  const [user, sp] = await Promise.all([requirePage(opts.permission ?? "reports:view"), searchParams])
  // The page is rendered in more than one pass per request; the permission check above runs on every pass, the data below is loaded once
  // per read-only request (request-memo.ts: never shared across requests, users or mutations).
  const key = [user.id, user.activeOrganisationId ?? "", JSON.stringify(opts)]
  return requestMemo(
    "report-context",
    key,
    () =>
      withActiveOrganisationContextForRender(user.id, user.activeOrganisationId, async (tx) => {
        const membership = await resolveActiveOrganisationForRender(user.id, user.activeOrganisationId ?? null)
        // Settings from the shared bundle, read on this transaction (org-render-context.ts): the layout's
        // module/licence/branding/demo lookups then reuse it instead of opening their own transactions.
        const bundle = membership ? await orgRenderContext(user.id, membership.organisationId) : null
        const settings = bundle ? bundle.settings : await getSettings(tx)
        const dataMode = settings.dataMode
        const today = todayFn(settings.timeZone)
        const { preset, range } = rangeFromParams(sp, today, settings.weekStartDay, settings.fyStartMonth, opts.fallback)
        // The history is reused across requests only while its data fingerprint is unchanged (see loadEngine's cacheScope).
        const cacheScope = membership ? engineCacheScope(user.id, membership.organisationId, membership.role, user.role) : undefined
        const engine = await loadEngine(getDb(), {
          today,
          settings,
          dataMode,
          platform: opts.platform,
          leadTypes: opts.leadTypes,
          money: opts.money,
          cacheScope,
        })
        return {
          user,
          sp,
          settings,
          today,
          preset,
          range,
          engine,
          imports: engine.lastImports,
          canImport: can(user.role, "imports:manage"),
          canExport: can(user.role, "reports:export"),
          canArchive: can(user.role, "records:archive"),
        }
      }),
    { ttlMs: REPORT_CONTEXT_TTL_MS },
  )
}
