/** Dry-run inventory only. No delete API is called from this script. */
import fs from "node:fs/promises"
import path from "node:path"
import { getDb } from "../src/db"
import * as s from "../src/db/schema"
import { ensureDatabase } from "../src/db/bootstrap"

const GRACE_DAYS = 30
const BUCKET = process.env.SUPABASE_STORAGE_BUCKET || "mis-imports"
type ObjectRow = { key: string; modified: string | null; size: number | null }

async function localObjects(root: string): Promise<ObjectRow[]> {
  const base = path.resolve(root),
    out: ObjectRow[] = []
  async function walk(dir: string) {
    let entries
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return
      throw e
    }
    for (const e of entries) {
      const full = path.join(dir, e.name)
      if (e.isDirectory()) await walk(full)
      else if (e.isFile()) {
        const rel = path.relative(base, full).replace(/\\/g, "/")
        if (!rel.startsWith("imports/")) continue
        const st = await fs.stat(full)
        out.push({ key: rel, modified: st.mtime.toISOString(), size: st.size })
      }
    }
  }
  await walk(base)
  return out
}

async function remoteObjects(): Promise<ObjectRow[]> {
  const url = process.env.SUPABASE_URL,
    key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error("Supabase inventory needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.")
  const out: ObjectRow[] = []
  const prefixes = ["imports"]
  while (prefixes.length) {
    const prefix = prefixes.pop()!
    for (let offset = 0; ; offset += 1000) {
      const res = await fetch(`${url.replace(/\/$/, "")}/storage/v1/object/list/${encodeURIComponent(BUCKET)}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, apikey: key, "content-type": "application/json" },
        body: JSON.stringify({ prefix, limit: 1000, offset, sortBy: { column: "name", order: "asc" } }),
      })
      if (!res.ok) throw new Error(`Storage listing failed (HTTP ${res.status}); no orphan decisions were produced.`)
      const data = (await res.json()) as {
        name?: string
        id?: string | null
        updated_at?: string
        created_at?: string
        metadata?: { size?: number }
      }[]
      for (const item of data) {
        if (!item.name) continue
        const objectKey = `${prefix}/${item.name}`
        if (item.id === null) prefixes.push(objectKey)
        else out.push({ key: objectKey, modified: item.updated_at ?? item.created_at ?? null, size: item.metadata?.size ?? null })
      }
      if (data.length < 1000) break
    }
  }
  return out
}

async function main() {
  await ensureDatabase()
  // If this query fails, abort the whole report. A transient DB outage must never make every object look orphaned.
  const batches = await getDb().select({ key: s.importBatches.storageKey }).from(s.importBatches)
  const referenced = new Set(batches.map((x) => x.key))
  const objects =
    process.env.STORAGE_DRIVER === "supabase" ? await remoteObjects() : await localObjects(process.env.STORAGE_LOCAL_DIR || ".data/uploads")
  const cutoff = Date.now() - GRACE_DAYS * 24 * 60 * 60 * 1000
  const rows = objects.map((o) => ({
    key: o.key,
    size: o.size,
    modified: o.modified,
    referenced: referenced.has(o.key),
    status: referenced.has(o.key)
      ? "referenced"
      : o.modified && Date.parse(o.modified) < cutoff
        ? "unreferenced-past-retention-review"
        : "unreferenced-in-retention",
  }))
  const report = {
    mode: "DRY RUN ONLY � no files deleted",
    generatedAt: new Date().toISOString(),
    retentionDays: GRACE_DAYS,
    objectCount: rows.length,
    referenceCount: referenced.size,
    dbLookup: "success",
    objects: rows,
  }
  process.stdout.write(JSON.stringify(report, null, 2) + "\n")
}
main().catch((e) => {
  process.stderr.write(`Inventory failed closed: ${e instanceof Error ? e.message : "unknown error"}\n`)
  process.exitCode = 1
})
