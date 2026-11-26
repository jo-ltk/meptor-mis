/** Reads application settings (merged with defaults) and configuration lists. Server only. */
import { asc, eq } from "drizzle-orm"
import { getDb, type DbOrTx } from "@/db"
import * as s from "@/db/schema"
import { clientProfile } from "@/lib/client-profile"
import { DEFAULT_SETTINGS, type AppSettings } from "@/lib/config/defaults"
import { LOOKUP_LISTS, normaliseKey, type LookupList } from "@/lib/domain"
import type { SourceInfo, StageInfo } from "@/lib/imports/validate"

export async function getSettings(db: DbOrTx = getDb()): Promise<AppSettings> {
  const rows = await db.select().from(s.settings)
  const out: Record<string, unknown> = { ...DEFAULT_SETTINGS }
  for (const r of rows) if (r.key in DEFAULT_SETTINGS) out[r.key] = r.value
  // The recruitment client works in Indian rupees only: other currencies are not offered (stored data is untouched).
  if (clientProfile() === "recruitment") {
    out.baseCurrency = "INR"
    out.currencies = ["INR"]
  }
  return out as AppSettings
}

export async function setSetting<K extends keyof AppSettings>(key: K, value: AppSettings[K], userId: string | null, db: DbOrTx = getDb()) {
  await db
    .insert(s.settings)
    .values({ key, value: value as never, updatedBy: userId })
    .onConflictDoUpdate({ target: s.settings.key, set: { value: value as never, updatedAt: new Date(), updatedBy: userId } })
}

export async function getStages(db: DbOrTx = getDb()) {
  return db.select().from(s.stageDefinitions).orderBy(asc(s.stageDefinitions.leadType), asc(s.stageDefinitions.sortOrder))
}

export async function getConfig(db: DbOrTx = getDb()) {
  const [stages, stageAliases, sources, sourceAliases, lookups] = await Promise.all([
    getStages(db),
    db.select().from(s.stageAliases),
    db.select().from(s.leadSources).orderBy(asc(s.leadSources.sortOrder)),
    db.select().from(s.sourceAliases),
    db.select().from(s.lookupValues).orderBy(asc(s.lookupValues.list), asc(s.lookupValues.sortOrder)),
  ])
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
      })
    ),
    stageRows: stages,
    stageAliases: new Map(stageAliases.map((a) => [`${a.leadType}|${normaliseKey(a.alias)}`, a.stageId])),
    stageAliasRows: stageAliases,
    sources: sources.filter((x) => x.isActive).map((x): SourceInfo => ({ id: x.id, name: x.name, platform: x.platform as SourceInfo["platform"] })),
    sourceRows: sources,
    sourceAliases: new Map(sourceAliases.map((a) => [normaliseKey(a.alias), a.sourceId])),
    sourceAliasRows: sourceAliases,
    lookups: lookupMap,
    lookupRows: lookups,
  }
}

export async function getDataMode(db: DbOrTx = getDb()) {
  const [row] = await db.select().from(s.settings).where(eq(s.settings.key, "dataMode"))
  return (row?.value as "live" | "demo" | undefined) ?? "live"
}
