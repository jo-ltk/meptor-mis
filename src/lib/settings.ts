/** Reads application settings (merged with defaults) and configuration lists. Server only. */
import { revalidateTag, unstable_cache } from "next/cache"
import { asc, eq } from "drizzle-orm"
import { getDb, type DbOrTx } from "@/db"
import { getCurrentOrgId, getUserDb, hasVerifiedContext } from "@/db/rls"
import * as s from "@/db/schema"
import { clientProfile } from "@/lib/client-profile"
import { DEFAULT_SETTINGS, type AppSettings } from "@/lib/config/defaults"
import { LOOKUP_LISTS, normaliseKey, type LookupList } from "@/lib/domain"
import type { SourceInfo, StageInfo } from "@/lib/imports/validate"

async function fetchSettings(db: DbOrTx): Promise<AppSettings> {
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

export async function setSetting<K extends keyof AppSettings>(key: K, value: AppSettings[K], userId: string | null, db: DbOrTx = getDb()) {
  await db
    .insert(s.settings)
    .values({ key, value: value as never, updatedBy: userId })
    .onConflictDoUpdate({ target: s.settings.key, set: { value: value as never, updatedAt: new Date(), updatedBy: userId } })
  try {
    revalidateTag("app-settings", "max")
  } catch {
    // Outside Next.js request/cache context (e.g. CLI scripts or unit tests)
  }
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

async function fetchDataMode(db: DbOrTx): Promise<"live" | "demo"> {
  const [row] = await db.select().from(s.settings).where(eq(s.settings.key, "dataMode"))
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
