/**
 * Back up / restore / verify the files in the private Supabase Storage bucket (database backups do not include them).
 *   pnpm storage:backup <folder>                       copy every file into <folder> (imports/YYYY/MM/ layout) + manifest.json
 *   pnpm storage:backup <folder> --verify              check the bucket still holds every manifest file with the same SHA-256
 *   pnpm storage:backup <folder> --restore             upload files missing from the bucket (never overwrites); each file is
 *                                                      checked against manifest.json before upload and re-downloaded after
 *   add --bucket <name> to select the backup/verification bucket; for a restore into a different bucket it is the explicit destination
 *   add --source-bucket <name> to assert the source bucket recorded in manifest.json
 * Reads SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY / SUPABASE_STORAGE_BUCKET from this shell. Prints counts and file keys only.
 * The folder holds personal data: keep it encrypted and outside Git and outside the web host.
 */
import fs from "node:fs/promises"
import path from "node:path"
import { backupBucket, restoreBucket, verifyBucket, type Manifest } from "@/lib/release/storage-backup"

const dir = process.argv[2]
const url = process.env.SUPABASE_URL
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!dir || dir.startsWith("--") || !url || !serviceKey) {
  console.error(
    "Usage: pnpm storage:backup <folder> [--restore | --verify] [--bucket <name>] [--source-bucket <name>]   (set staging SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in this shell first)",
  )
  process.exit(2)
}
const flag = (name: string) => process.argv.includes(name)
const bucketArg = process.argv.indexOf("--bucket")
const bucket = bucketArg > 0 ? process.argv[bucketArg + 1] : process.env.SUPABASE_STORAGE_BUCKET || "mis-imports"
if (!bucket || bucket.startsWith("--")) {
  console.error("--bucket needs a bucket name.")
  process.exit(2)
}
const o = { url, serviceKey, bucket }
const root = path.resolve(dir)
const manifestPath = path.join(root, "manifest.json")
const sourceBucketArg = process.argv.indexOf("--source-bucket")
const requestedSourceBucket = sourceBucketArg > 0 ? process.argv[sourceBucketArg + 1] : undefined
if (sourceBucketArg > 0 && (!requestedSourceBucket || requestedSourceBucket.startsWith("--"))) {
  console.error("--source-bucket needs a bucket name.")
  process.exit(2)
}

async function walk(d: string, prefix = ""): Promise<string[]> {
  const out: string[] = []
  for (const e of await fs.readdir(d, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${e.name}` : e.name
    if (e.isDirectory()) out.push(...(await walk(path.join(d, e.name), rel)))
    else out.push(rel)
  }
  return out
}

async function readManifest(): Promise<Manifest> {
  try {
    return JSON.parse(await fs.readFile(manifestPath, "utf8")) as Manifest
  } catch {
    throw new Error(`No readable manifest.json in ${root}. Restores and verification need the manifest written by the backup.`)
  }
}

// Wrapped in main(): tsx compiles this script as CommonJS, where top-level await is not allowed.
async function main() {
  if (flag("--restore")) {
    if (flag("--verify")) throw new Error("Choose either --restore or --verify, not both.")
    const manifest = await readManifest()
    const sourceBucket = requestedSourceBucket ?? manifest.bucket
    if (bucket !== manifest.bucket && bucketArg <= 0) {
      throw new Error("Restoring to a different bucket requires an explicit --bucket destination.")
    }
    const r = await restoreBucket(
      o,
      {
        list: async () => (await walk(root)).filter((k) => k !== "manifest.json"),
        read: async (k) => new Uint8Array(await fs.readFile(path.join(root, k))),
      },
      manifest,
      sourceBucket,
    )
    console.log(
      `Bucket "${bucket}": restored ${r.restored} file(s) (${r.verified} re-downloaded and checksum-verified); ${r.skipped} already present (not overwritten).`,
    )
    const v = await verifyBucket(o, manifest)
    console.log(
      `Verification: ${v.checked} manifest file(s) checked; missing ${v.missing.length}; checksum mismatches ${v.mismatched.length}.`,
    )
    if (!v.ok) {
      for (const k of [...v.missing, ...v.mismatched]) console.log(`  problem: ${k}`)
      process.exit(1)
    }
  } else if (flag("--verify")) {
    const manifest = await readManifest()
    if (requestedSourceBucket && manifest.bucket !== requestedSourceBucket)
      throw new Error("Backup manifest does not match the expected source bucket.")
    if (bucket !== manifest.bucket && bucketArg <= 0)
      throw new Error("Verifying a different bucket requires an explicit --bucket destination.")
    const v = await verifyBucket(o, manifest)
    console.log(
      `Bucket "${bucket}": ${v.checked} file(s) checked; missing ${v.missing.length}; checksum mismatches ${v.mismatched.length}.`,
    )
    for (const k of [...v.missing, ...v.mismatched]) console.log(`  problem: ${k}`)
    process.exit(v.ok ? 0 : 1)
  } else {
    await fs.mkdir(root, { recursive: true })
    const r = await backupBucket(o, {
      write: async (k, data) => {
        const f = path.join(root, k)
        await fs.mkdir(path.dirname(f), { recursive: true })
        await fs.writeFile(f, data)
      },
    })
    await fs.writeFile(manifestPath, JSON.stringify(r.manifest, null, 2))
    console.log(
      `Bucket "${bucket}": backed up ${r.files} file(s), ${r.bytes} bytes, into ${root} (manifest.json holds a SHA-256 per file).`,
    )
  }
}
main().catch((e) => {
  console.error("Storage backup failed:", e instanceof Error ? e.message : e)
  process.exit(1)
})
