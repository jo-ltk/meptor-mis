/**
 * Back up / restore the files in the private Supabase Storage bucket (database backups do not include them).
 *   pnpm storage:backup <folder>            copy every file from the bucket into <folder> (keeps the imports/YYYY/MM/ layout)
 *   pnpm storage:backup <folder> --restore  upload files that are missing from the bucket (never overwrites)
 * Reads SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY / SUPABASE_STORAGE_BUCKET from this shell. Prints counts only.
 * The folder holds personal data: keep it encrypted and outside Git and outside the web host.
 */
import fs from "node:fs/promises"
import path from "node:path"
import { backupBucket, restoreBucket } from "@/lib/release/storage-backup"

const dir = process.argv[2]
const url = process.env.SUPABASE_URL
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!dir || !url || !serviceKey) {
  console.error("Usage: pnpm storage:backup <folder> [--restore]   (set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in this shell first)")
  process.exit(2)
}
const o = { url, serviceKey, bucket: process.env.SUPABASE_STORAGE_BUCKET || "mis-imports" }
const root = path.resolve(dir)

async function walk(d: string, prefix = ""): Promise<string[]> {
  const out: string[] = []
  for (const e of await fs.readdir(d, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${e.name}` : e.name
    if (e.isDirectory()) out.push(...(await walk(path.join(d, e.name), rel)))
    else out.push(rel)
  }
  return out
}

if (process.argv.includes("--restore")) {
  const r = await restoreBucket(o, { list: () => walk(root), read: async (k) => new Uint8Array(await fs.readFile(path.join(root, k))) })
  console.log(`Restored ${r.restored} file(s); ${r.skipped} already present.`)
} else {
  const r = await backupBucket(o, {
    write: async (k, data) => {
      const f = path.join(root, k)
      await fs.mkdir(path.dirname(f), { recursive: true })
      await fs.writeFile(f, data)
    },
  })
  console.log(`Backed up ${r.files} file(s), ${r.bytes} bytes, into ${root}.`)
}
