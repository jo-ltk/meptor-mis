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

export type AssetUpload = { data: Uint8Array } | null
type StoredAsset = { key: string; type: string }
export type AssetChange = { stored: StoredAsset | null; remove: boolean }
const NO_CHANGE: AssetChange = { stored: null, remove: false }

export type SaveBrandingParams = {
  organisationId: string
  userId: string | null
  input: unknown
  logo?: AssetChange
  favicon?: AssetChange
}

/**
 * Validates the whole submission first (fields and images), then stores the new images for saveBranding to link. Nothing is stored when
 * any part is invalid. Never call this inside a transaction: the upload would keep the only database connection waiting.
 */
export async function storeBrandingAssets(p: {
  organisationId: string
  input: unknown
  logo: AssetUpload
  favicon: AssetUpload
  storage?: Storage
}): Promise<Record<AssetKind, StoredAsset | null>> {
  brandingInputSchema.parse(p.input)
  const types = {
    logo: p.logo && validateAsset("logo", p.logo.data),
    favicon: p.favicon && validateAsset("favicon", p.favicon.data),
  }
  const stored: Record<AssetKind, StoredAsset | null> = { logo: null, favicon: null }
  for (const kind of ["logo", "favicon"] as const) {
    const file = p[kind]
    const type = types[kind]
    if (!file || !type) continue
    const key = newBrandingKey(p.organisationId, type)
    await (p.storage ?? getStorage()).write(key, file.data, IMAGE_MIME[type])
    stored[kind] = { key, type: IMAGE_MIME[type] }
  }
  return stored
}

/**
 * Writes the settings row. New images must already be stored (storeBrandingAssets). Replaced images are unlinked from settings; the
 * stored objects are left in private storage (the storage layer has no delete).
 */
export async function saveBranding(db: DbOrTx, p: SaveBrandingParams): Promise<{ before: Branding; after: Branding }> {
  const input = brandingInputSchema.parse(p.input)
  const before = await readBranding(db, p.organisationId)
  const assets = { ...before.assets }
  let changed = false
  for (const kind of ["logo", "favicon"] as const) {
    const change = p[kind] ?? NO_CHANGE
    const keyField = kind === "logo" ? "logoKey" : "faviconKey"
    const typeField = kind === "logo" ? "logoType" : "faviconType"
    if (change.stored) {
      assets[keyField] = change.stored.key
      assets[typeField] = change.stored.type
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
