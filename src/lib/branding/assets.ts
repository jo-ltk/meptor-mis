/** Validation of uploaded brand images. SVG is rejected on purpose: it can carry scripts. Content is sniffed, never trusted. */
export type AssetKind = "logo" | "favicon"
export type ImageType = "png" | "jpg" | "webp" | "ico"

export const ASSET_LIMITS: Record<AssetKind, { maxBytes: number; types: ImageType[]; label: string }> = {
  logo: { maxBytes: 512 * 1024, types: ["png", "jpg", "webp"], label: "PNG, JPEG or WebP, up to 512 KB" },
  favicon: { maxBytes: 128 * 1024, types: ["png", "ico"], label: "PNG or ICO, up to 128 KB" },
}

export const IMAGE_MIME: Record<ImageType, string> = { png: "image/png", jpg: "image/jpeg", webp: "image/webp", ico: "image/x-icon" }

export class AssetRejectedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "AssetRejectedError"
  }
}

export function sniffImage(d: Uint8Array): ImageType | null {
  if (
    d.length >= 8 &&
    d[0] === 0x89 &&
    d[1] === 0x50 &&
    d[2] === 0x4e &&
    d[3] === 0x47 &&
    d[4] === 0x0d &&
    d[5] === 0x0a &&
    d[6] === 0x1a &&
    d[7] === 0x0a
  )
    return "png"
  if (d.length >= 3 && d[0] === 0xff && d[1] === 0xd8 && d[2] === 0xff) return "jpg"
  if (d.length >= 12 && String.fromCharCode(...d.slice(0, 4)) === "RIFF" && String.fromCharCode(...d.slice(8, 12)) === "WEBP") return "webp"
  if (d.length >= 6 && d[0] === 0 && d[1] === 0 && d[2] === 1 && d[3] === 0 && (d[4] ?? 0) > 0) return "ico"
  return null
}

/** Throws AssetRejectedError with a plain message; returns the detected type. */
export function validateAsset(kind: AssetKind, data: Uint8Array): ImageType {
  const { maxBytes, types, label } = ASSET_LIMITS[kind]
  const name = kind === "logo" ? "logo" : "favicon"
  if (!data.length) throw new AssetRejectedError(`The ${name} file is empty.`)
  if (data.length > maxBytes) throw new AssetRejectedError(`The ${name} is too large. Use ${label}.`)
  const type = sniffImage(data)
  if (!type || !types.includes(type)) throw new AssetRejectedError(`The ${name} must be ${label}.`)
  return type
}
