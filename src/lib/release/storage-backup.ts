/**
 * Copies every file of the private Supabase bucket to a local folder (backup) and back (restore).
 * Supabase database backups do NOT include the files in Storage, so this is a separate backup.
 * Pure: fetch and the file sink/source are injected so it can be tested. Run through scripts/backup-storage.ts.
 */
import { createHash } from "node:crypto"

type F = typeof fetch
export type ManifestEntry = { key: string; bytes: number; sha256: string }
export type Manifest = { createdAt: string; bucket: string; files: ManifestEntry[] }
export const sha256Hex = (data: Uint8Array) => createHash("sha256").update(data).digest("hex")
const contentTypeFor = (key: string) =>
  key.endsWith(".csv")
    ? "text/csv"
    : key.endsWith(".png")
      ? "image/png"
      : key.endsWith(".jpg")
        ? "image/jpeg"
        : key.endsWith(".webp")
          ? "image/webp"
          : key.endsWith(".ico")
            ? "image/x-icon"
            : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
export type BackupIo = {
  write(key: string, data: Uint8Array): Promise<void>
  read(key: string): Promise<Uint8Array>
  list(): Promise<string[]>
}
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}"
// The bucket holds import originals (imports/<org uuid>/YYYY/MM/<uuid>.xlsx|csv, older ones without the org) and branding logos
// (branding/<org uuid>/<uuid>.png|jpg|webp|ico) — both are business files and both must be backed up.
const KEY = new RegExp(`^(?:imports/(?:${UUID}/)?\\d{4}/\\d{2}/${UUID}\\.(?:xlsx|csv)|branding/${UUID}/${UUID}\\.(?:png|jpg|webp|ico))$`, "i")
const BUCKET = /^[a-z0-9][a-z0-9._-]{0,99}$/i

function assertBucket(bucket: string) {
  if (typeof bucket !== "string" || !BUCKET.test(bucket) || bucket.includes("..")) throw new Error("Storage bucket name is invalid.")
}

function assertManifest(manifest: Manifest, expectedSourceBucket: string) {
  assertBucket(expectedSourceBucket)
  if (
    !manifest ||
    !BUCKET.test(manifest.bucket) ||
    manifest.bucket.includes("..") ||
    manifest.bucket !== expectedSourceBucket ||
    !Array.isArray(manifest.files)
  )
    throw new Error("Backup manifest does not match the expected source bucket.")
  const seen = new Set<string>()
  for (const entry of manifest.files) {
    if (
      !entry ||
      !KEY.test(entry.key) ||
      seen.has(entry.key) ||
      !Number.isSafeInteger(entry.bytes) ||
      entry.bytes < 0 ||
      !/^[a-f0-9]{64}$/i.test(entry.sha256)
    )
      throw new Error("Backup manifest contains an invalid file entry.")
    seen.add(entry.key)
  }
}

function ctx(o: { url: string; serviceKey: string; bucket: string; fetchImpl?: F }) {
  assertBucket(o.bucket)
  return {
    f: o.fetchImpl ?? fetch,
    base: o.url.replace(/\/$/, "") + "/storage/v1",
    bucket: encodeURIComponent(o.bucket),
    auth: { Authorization: `Bearer ${o.serviceKey}`, apikey: o.serviceKey },
  }
}

/** Every object key in the bucket (walks the folder levels imports/YYYY/MM/). */
export async function listBucketKeys(o: { url: string; serviceKey: string; bucket: string; fetchImpl?: F }): Promise<string[]> {
  const { f, base, bucket, auth } = ctx(o)
  const keys: string[] = []
  const walk = async (prefix: string) => {
    for (let offset = 0; ; offset += 100) {
      const res = await f(`${base}/object/list/${bucket}`, {
        method: "POST",
        headers: { ...auth, "content-type": "application/json" },
        body: JSON.stringify({ prefix, limit: 100, offset, sortBy: { column: "name", order: "asc" } }),
      })
      if (!res.ok) throw new Error(`Listing "${prefix}" failed (HTTP ${res.status})`)
      const items = (await res.json()) as { name: string; id: string | null }[]
      for (const it of items) {
        const path = prefix ? `${prefix}/${it.name}` : it.name
        if (it.id === null) await walk(path)
        else keys.push(path)
      }
      if (items.length < 100) break
    }
  }
  await walk("")
  return keys
}

/** Downloads every object and returns a manifest (size + SHA-256 per file) so restores can be verified byte for byte. */
export async function backupBucket(o: { url: string; serviceKey: string; bucket: string; fetchImpl?: F }, io: Pick<BackupIo, "write">) {
  const { f, base, bucket, auth } = ctx(o)
  const keys = await listBucketKeys(o)
  if (keys.some((key) => !KEY.test(key)))
    throw new Error("Bucket contains an unsupported object key; refusing to write outside the backup layout.")
  if (new Set(keys).size !== keys.length)
    throw new Error("Bucket listing contains duplicate object keys; refusing to create an ambiguous manifest.")
  let bytes = 0
  const files: ManifestEntry[] = []
  for (const key of keys) {
    const res = await f(`${base}/object/authenticated/${bucket}/${key}`, { headers: auth })
    if (!res.ok) throw new Error(`Download of ${key} failed (HTTP ${res.status})`)
    const data = new Uint8Array(await res.arrayBuffer())
    await io.write(key, data)
    bytes += data.byteLength
    files.push({ key, bytes: data.byteLength, sha256: sha256Hex(data) })
  }
  const manifest: Manifest = { createdAt: new Date().toISOString(), bucket: o.bucket, files }
  return { files: keys.length, bytes, manifest }
}

async function download(o: { url: string; serviceKey: string; bucket: string; fetchImpl?: F }, key: string) {
  const { f, base, bucket, auth } = ctx(o)
  const res = await f(`${base}/object/authenticated/${bucket}/${key}`, { headers: auth })
  return res.ok ? new Uint8Array(await res.arrayBuffer()) : null
}

/** Compares the bucket against a backup manifest: every file must exist with the same SHA-256. */
export async function verifyBucket(o: { url: string; serviceKey: string; bucket: string; fetchImpl?: F }, manifest: Manifest) {
  assertBucket(o.bucket)
  assertManifest(manifest, manifest?.bucket)
  const missing: string[] = [],
    mismatched: string[] = []
  for (const e of manifest.files) {
    const data = await download(o, e.key)
    if (!data) missing.push(e.key)
    else if (data.byteLength !== e.bytes || sha256Hex(data) !== e.sha256.toLowerCase()) mismatched.push(e.key)
  }
  return { checked: manifest.files.length, missing, mismatched, ok: !missing.length && !mismatched.length }
}

/**
 * Uploads backed-up files that are missing from the bucket. Never overwrites an existing file.
 * With a manifest, each local file is checked against its recorded SHA-256 BEFORE upload (a damaged backup is refused)
 * and downloaded again AFTER upload to prove the stored copy is byte-identical.
 */
export async function restoreBucket(
  o: { url: string; serviceKey: string; bucket: string; fetchImpl?: F },
  io: Pick<BackupIo, "list" | "read">,
  manifest?: Manifest,
  expectedSourceBucket = manifest?.bucket,
) {
  if (manifest) assertManifest(manifest, expectedSourceBucket ?? "")
  const { f, base, bucket, auth } = ctx(o)
  const existing = new Set(await listBucketKeys(o))
  const expected = new Map((manifest?.files ?? []).map((e) => [e.key, e]))
  const seen = new Set<string>()
  let restored = 0
  let skipped = 0
  let verified = 0
  for (const key of await io.list()) {
    if (!KEY.test(key)) throw new Error("Backup contains an unsupported object key; refusing to restore outside the backup layout.")
    if (seen.has(key)) throw new Error("Backup contains a duplicate object key.")
    seen.add(key)
    if (existing.has(key)) {
      skipped++
      continue
    }
    const data = await io.read(key)
    const entry = expected.get(key)
    if (manifest && !entry) throw new Error(`${key} is not in the backup manifest; refusing to restore an unknown file.`)
    if (entry && (data.byteLength !== entry.bytes || sha256Hex(data) !== entry.sha256.toLowerCase()))
      throw new Error(`${key} does not match its backup size or checksum; the backup copy is damaged.`)
    const sign = await f(`${base}/object/upload/sign/${bucket}/${key}`, { method: "POST", headers: auth })
    if (!sign.ok) throw new Error(`Could not prepare upload of ${key} (HTTP ${sign.status})`)
    const { url } = (await sign.json()) as { url: string }
    const up = await f(`${base}${url}`, { method: "PUT", headers: { "content-type": contentTypeFor(key) }, body: data as BodyInit })
    if (!up.ok) throw new Error(`Upload of ${key} failed (HTTP ${up.status})`)
    restored++
    if (entry) {
      const back = await download(o, key)
      if (!back || back.byteLength !== entry.bytes || sha256Hex(back) !== entry.sha256.toLowerCase())
        throw new Error(`${key} was uploaded but the stored copy does not match the backup size or checksum.`)
      verified++
    }
  }
  if (manifest) {
    const result = await verifyBucket(o, manifest)
    if (!result.ok)
      throw new Error(`Restore destination verification failed (${result.missing.length} missing, ${result.mismatched.length} mismatched).`)
  }
  return { restored, skipped, verified }
}
