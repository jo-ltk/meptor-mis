/**
 * Copies every file of the private Supabase bucket to a local folder (backup) and back (restore).
 * Supabase database backups do NOT include the files in Storage, so this is a separate backup.
 * Pure: fetch and the file sink/source are injected so it can be tested. Run through scripts/backup-storage.ts.
 */
type F = typeof fetch
export type BackupIo = {
  write(key: string, data: Uint8Array): Promise<void>
  read(key: string): Promise<Uint8Array>
  list(): Promise<string[]>
}
const KEY = /^imports\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.(xlsx|csv)$/

function ctx(o: { url: string; serviceKey: string; bucket: string; fetchImpl?: F }) {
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

export async function backupBucket(o: { url: string; serviceKey: string; bucket: string; fetchImpl?: F }, io: Pick<BackupIo, "write">) {
  const { f, base, bucket, auth } = ctx(o)
  const keys = await listBucketKeys(o)
  let bytes = 0
  for (const key of keys) {
    const res = await f(`${base}/object/authenticated/${bucket}/${key}`, { headers: auth })
    if (!res.ok) throw new Error(`Download of ${key} failed (HTTP ${res.status})`)
    const data = new Uint8Array(await res.arrayBuffer())
    await io.write(key, data)
    bytes += data.byteLength
  }
  return { files: keys.length, bytes }
}

/** Uploads backed-up files that are missing from the bucket. Never overwrites an existing file. */
export async function restoreBucket(o: { url: string; serviceKey: string; bucket: string; fetchImpl?: F }, io: Pick<BackupIo, "list" | "read">) {
  const { f, base, bucket, auth } = ctx(o)
  const existing = new Set(await listBucketKeys(o))
  let restored = 0
  let skipped = 0
  for (const key of await io.list()) {
    if (!KEY.test(key)) continue
    if (existing.has(key)) {
      skipped++
      continue
    }
    const sign = await f(`${base}/object/upload/sign/${bucket}/${key}`, { method: "POST", headers: auth })
    if (!sign.ok) throw new Error(`Could not prepare upload of ${key} (HTTP ${sign.status})`)
    const { url } = (await sign.json()) as { url: string }
    const up = await f(`${base}${url}`, { method: "PUT", headers: { "content-type": key.endsWith(".csv") ? "text/csv" : "application/octet-stream" }, body: (await io.read(key)) as BodyInit })
    if (!up.ok) throw new Error(`Upload of ${key} failed (HTTP ${up.status})`)
    restored++
  }
  return { restored, skipped }
}
