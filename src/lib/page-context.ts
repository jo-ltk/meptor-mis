import "server-only"
import { getDb } from "@/db"
import type { Platform } from "@/lib/domain"
import { today as todayFn } from "@/lib/dates"
import { lastImports } from "@/lib/imports/service"
import { can, type Permission } from "@/lib/permissions"
import { rangeFromParams, type Preset, type SearchParams } from "@/lib/period"
import { loadEngine } from "@/lib/reporting/load"
import { requirePage } from "@/lib/session"
import { getDataMode, getSettings } from "@/lib/settings"
import { withUserContext } from "@/db/rls"

/** Shared loader for report pages: auth check → settings → period → engine → freshness. */
export async function reportContext(searchParams: Promise<SearchParams>, opts: { permission?: Permission; fallback?: Preset; platform?: Platform } = {}) {
  const user = await requirePage(opts.permission ?? "reports:view")
  return withUserContext(user.id, async () => {
    const sp = await searchParams
    const db = getDb()
    const [settings, dataMode] = await Promise.all([getSettings(db), getDataMode(db)])
    const today = todayFn(settings.timeZone)
    const { preset, range } = rangeFromParams(sp, today, settings.weekStartDay, settings.fyStartMonth, opts.fallback)
    const [engine, imports] = await Promise.all([loadEngine(db, { today, settings, dataMode, platform: opts.platform }), lastImports(db)])
    return { user, sp, settings, today, preset, range, engine, imports, canImport: can(user.role, "imports:manage"), canExport: can(user.role, "reports:export"), canArchive: can(user.role, "records:archive") }
  })
}
