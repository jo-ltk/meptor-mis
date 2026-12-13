import "server-only"
import { getDb } from "@/db"
import type { LeadType, Platform } from "@/lib/domain"
import { today as todayFn } from "@/lib/dates"
import { lastImports } from "@/lib/imports/service"
import { can, type Permission } from "@/lib/permissions"
import { rangeFromParams, type Preset, type SearchParams } from "@/lib/period"
import { loadEngine } from "@/lib/reporting/load"
import { requirePage } from "@/lib/session"
import { getDataMode, getSettings } from "@/lib/settings"
import { withActiveOrganisationContextForRender } from "@/lib/organisation-context"

/**
 * Shared loader for report pages: auth check → settings → period → engine → freshness.
 * `leadTypes` / `money: false` load only what the page shows (see `loadEngine`); the figures stay identical.
 */
export async function reportContext(
  searchParams: Promise<SearchParams>,
  opts: { permission?: Permission; fallback?: Preset; platform?: Platform; leadTypes?: readonly LeadType[]; money?: boolean } = {},
) {
  const [user, sp] = await Promise.all([
    requirePage(opts.permission ?? "reports:view"),
    searchParams,
  ])
  // Settings are RLS-protected: they can only be read inside a verified user + organisation context.
  return withActiveOrganisationContextForRender(user.id, user.activeOrganisationId, async (tx) => {
    const [settings, dataMode] = await Promise.all([getSettings(tx), getDataMode(tx)])
    const today = todayFn(settings.timeZone)
    const { preset, range } = rangeFromParams(sp, today, settings.weekStartDay, settings.fyStartMonth, opts.fallback)
    const db = getDb()
    const [engine, imports] = await Promise.all([loadEngine(db, { today, settings, dataMode, platform: opts.platform, leadTypes: opts.leadTypes, money: opts.money }), lastImports(db)])
    return { user, sp, settings, today, preset, range, engine, imports, canImport: can(user.role, "imports:manage"), canExport: can(user.role, "reports:export"), canArchive: can(user.role, "records:archive") }
  })
}
