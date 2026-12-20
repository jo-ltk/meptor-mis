/** Reads application settings (merged with defaults) and configuration lists. Server only. */
import { revalidateTag, unstable_cache } from "next/cache"
import { and, asc, eq } from "drizzle-orm"
import type { AnyPgColumn } from "drizzle-orm/pg-core"
import { getDb, type DbOrTx } from "@/db"
import { getCurrentOrgId, getUserDb, hasVerifiedContext } from "@/db/rls"
import * as s from "@/db/schema"
import { clientProfile } from "@/lib/client-profile"
import { DEFAULT_SETTINGS, type AppSettings } from "@/lib/config/defaults"
import { LOOKUP_LISTS, normaliseKey, type LookupList } from "@/lib/domain"
import type { SourceInfo, StageInfo } from "@/lib/imports/validate"

/**
 * Organisation that owns settings reads and writes: the verified active organisation. Single-tenant tooling with no
 * request context (CLI seeds, PGlite dev, unit tests) falls back to the original organisation created by migration 0019;
 * under RLS that fallback can only ever see nothing, never another tenant's rows.
 */
export const LEGACY_ORGANISATION_ID = "00000000-0000-4000-8000-000000000001"
const settingsOrgId = (explicit?: string | null) => explicit ?? getCurrentOrgId() ?? LEGACY_ORGANISATION_ID

/** Settings rows merged over the defaults, exactly as fetchSettings returns them (shared with the render bundle). */
export function settingsFromRows(rows: readonly { key: string; value: unknown }[]): AppSettings {
  const out: Record<string, unknown> = { ...DEFAULT_SETTINGS }
  for (const r of rows) if (r.key in DEFAULT_SETTINGS) out[r.key] = r.value
  // The recruitment client works in Indian rupees only: other currencies are not offered (stored data is untouched).
  if (clientProfile() === "recruitment") {
    out.baseCurrency = "INR"
    out.currencies = ["INR"]
  }
  return out as AppSettings
}

async function fetchSettings(db: DbOrTx): Promise<AppSettings> {
  const rows = await db.select().from(s.settings).where(eq(s.settings.organisationId, settingsOrgId()))
  return settingsFromRows(rows)
}

// Only reads made under a verified user context may populate this shared entry: outside withUserContext the
// settings SELECT policy returns no rows, and caching that empty result would serve defaults to everyone.
const getCachedSettings = (orgKey: string) =>
  unstable_cache(() => fetchSettings(getUserDb()), ["app-settings", orgKey], {
    tags: ["app-settings", `app-settings:${orgKey}`],
    revalidate: 60,
  })()

export async function getSettings(db?: DbOrTx): Promise<AppSettings> {
  if (db) return fetchSettings(db)
  if (!hasVerifiedContext()) return fetchSettings(getDb())
  try {
    return await getCachedSettings(getCurrentOrgId() ?? "global")
  } catch {
    return fetchSettings(getDb())
  }
}

export async function setSetting<K extends keyof AppSettings>(
  key: K,
  value: AppSettings[K],
  userId: string | null,
  db: DbOrTx = getDb(),
  organisationId?: string | null,
) {
  const organisation = settingsOrgId(organisationId)
  await db
    .insert(s.settings)
    .values({ organisationId: organisation, key, value: value as never, updatedBy: userId })
    .onConflictDoUpdate({
      target: [s.settings.organisationId, s.settings.key],
      set: { value: value as never, updatedAt: new Date(), updatedBy: userId },
    })
  try {
    revalidateTag("app-settings", "max")
  } catch {
    // Outside Next.js request/cache context (e.g. CLI scripts or unit tests)
  }
}

/**
 * Organisation filter for the per-organisation configuration tables, matching their RLS policy. RLS alone is not enough
 * where the connection bypasses it (local PGlite runs as superuser), which made Settings list every organisation's stages.
 * Without an organisation context (scripts, unit tests) nothing is added and RLS decides as before.
 */
export function inCurrentOrg(column: AnyPgColumn) {
  const org = getCurrentOrgId()
  return org ? eq(column, org) : undefined
}

export async function getStages(db: DbOrTx = getDb()) {
  return db
    .select()
    .from(s.stageDefinitions)
    .where(inCurrentOrg(s.stageDefinitions.organisationId))
    .orderBy(asc(s.stageDefinitions.leadType), asc(s.stageDefinitions.sortOrder))
}

export async function getConfig(db: DbOrTx = getDb()) {
  // Sequential: pool max 1, parallel bursts on one tx crashed Settings.
  const stages = await getStages(db)
  const stageAliases = await db.select().from(s.stageAliases).where(inCurrentOrg(s.stageAliases.organisationId))
  const sources = await db.select().from(s.leadSources).where(inCurrentOrg(s.leadSources.organisationId)).orderBy(asc(s.leadSources.sortOrder))
  const sourceAliases = await db.select().from(s.sourceAliases).where(inCurrentOrg(s.sourceAliases.organisationId))
  const lookups = await db.select().from(s.lookupValues).where(inCurrentOrg(s.lookupValues.organisationId))
    .orderBy(asc(s.lookupValues.list), asc(s.lookupValues.sortOrder))
  const lookupMap = Object.fromEntries(LOOKUP_LISTS.map((l) => [l, [] as string[]])) as Record<LookupList, string[]>
  for (const l of lookups) if (l.isActive && l.list in lookupMap) lookupMap[l.list as LookupList].push(l.value)
  return {
    stages: stages.map(
      (x): StageInfo => ({
        id: x.id,
        leadType: x.leadType,
        key: x.key,
        label: x.label,
        rank: x.rank,
        category: x.category as StageInfo["category"],
        dateField: x.dateField,
        isActive: x.isActive,
      }),
    ),
    stageRows: stages,
    stageAliases: new Map(stageAliases.map((a) => [`${a.leadType}|${normaliseKey(a.alias)}`, a.stageId])),
    stageAliasRows: stageAliases,
    sources: sources
      .filter((x) => x.isActive)
      .map((x): SourceInfo => ({ id: x.id, name: x.name, platform: x.platform as SourceInfo["platform"] })),
    sourceRows: sources,
    sourceAliases: new Map(sourceAliases.map((a) => [normaliseKey(a.alias), a.sourceId])),
    sourceAliasRows: sourceAliases,
    lookups: lookupMap,
    lookupRows: lookups,
  }
}

async function fetchDataMode(db: DbOrTx): Promise<"live" | "demo"> {
  const [row] = await db
    .select()
    .from(s.settings)
    .where(and(eq(s.settings.organisationId, settingsOrgId()), eq(s.settings.key, "dataMode")))
  return (row?.value as "live" | "demo" | undefined) ?? "live"
}

const getCachedDataMode = (orgKey: string) =>
  unstable_cache(() => fetchDataMode(getUserDb()), ["app-data-mode", orgKey], {
    tags: ["app-settings", `app-settings:${orgKey}`],
    revalidate: 60,
  })()

export async function getDataMode(db?: DbOrTx) {
  if (db) return fetchDataMode(db)
  if (!hasVerifiedContext()) return fetchDataMode(getDb())
  try {
    return await getCachedDataMode(getCurrentOrgId() ?? "global")
  } catch {
    return fetchDataMode(getDb())
  }
}
