/** Organisation branding persistence. Server only. Reads/writes the per-organisation `branding` settings row. */
import { and, eq } from "drizzle-orm"
import type { DbOrTx } from "@/db"
import * as s from "@/db/schema"
import { getSettings, setSetting } from "@/lib/settings"
import { getStorage, newBrandingKey, type Storage } from "@/lib/storage"
import { AssetRejectedError, IMAGE_MIME, validateAsset, type AssetKind } from "./assets"
import { brandingInputSchema, DEFAULT_BRANDING, normaliseBranding, type Branding } from "./model"

/** Branding of the active organisation (cached with the rest of the settings, invalidated on save). */
export async function getBranding(db?: DbOrTx): Promise<Branding> {
  return normaliseBranding((await getSettings(db)).branding)
}

/** Uncached read for one explicit organisation. Under RLS another organisation's row is simply not visible. */
export async function readBranding(db: DbOrTx, organisationId: string): Promise<Branding> {
  const [row] = await db
    .select({ value: s.settings.value })
    .from(s.settings)
    .where(and(eq(s.settings.organisationId, organisationId), eq(s.settings.key, "branding")))
  return normaliseBranding(row?.value)
}

export type AssetChange = { file: { data: Uint8Array } | null; remove: boolean }
const NO_CHANGE: AssetChange = { file: null, remove: false }

export type SaveBrandingParams = {
  organisationId: string
  userId: string | null
  input: unknown
  logo?: AssetChange
  favicon?: AssetChange
  storage?: Storage
}

/**
 * Validates the whole submission first (fields and images), then stores new images, then writes the settings row.
 * Nothing is written when any part is invalid. Replaced images are unlinked from settings; the stored objects are left
 * in private storage (the storage layer has no delete).
 */
export async function saveBranding(db: DbOrTx, p: SaveBrandingParams): Promise<{ before: Branding; after: Branding }> {
  const input = brandingInputSchema.parse(p.input)
  const before = await readBranding(db, p.organisationId)

  const plan: Record<AssetKind, { change: AssetChange; type: ReturnType<typeof validateAsset> | null }> = {
    logo: { change: p.logo ?? NO_CHANGE, type: null },
    favicon: { change: p.favicon ?? NO_CHANGE, type: null },
  }
  for (const kind of ["logo", "favicon"] as const) {
    const f = plan[kind].change.file
    if (f) plan[kind].type = validateAsset(kind, f.data)
  }

  const storage = p.storage ?? getStorage()
  const assets = { ...before.assets }
  let changed = false
  for (const kind of ["logo", "favicon"] as const) {
    const { change, type } = plan[kind]
    const keyField = kind === "logo" ? "logoKey" : "faviconKey"
    const typeField = kind === "logo" ? "logoType" : "faviconType"
    if (change.file && type) {
      const key = newBrandingKey(p.organisationId, type)
      await storage.write(key, change.file.data, IMAGE_MIME[type])
      assets[keyField] = key
      assets[typeField] = IMAGE_MIME[type]
      changed = true
    } else if (change.remove && assets[keyField]) {
      assets[keyField] = null
      assets[typeField] = null
      changed = true
    }
  }
  if (changed) assets.version = before.assets.version + 1

  const after: Branding = { ...input, assets }
  await setSetting("branding", after as never, p.userId, db, p.organisationId)
  return { before, after }
}

export { AssetRejectedError, DEFAULT_BRANDING }
