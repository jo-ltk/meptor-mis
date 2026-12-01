// Checks a `pnpm storage:backup` folder offline: every manifest.json entry exists with the recorded size and SHA-256,
// and the folder holds no files the manifest does not list. Prints counts only (no file contents).
// Usage: node scripts/backup/verify-storage-manifest.mjs <folder>
import { createHash } from "node:crypto"
import fs from "node:fs/promises"
import path from "node:path"

const root = process.argv[2]
if (!root) {
  console.error("Usage: node scripts/backup/verify-storage-manifest.mjs <folder>")
  process.exit(2)
}
const ignored = new Set(["manifest.json", "SHA256SUMS"])

async function walk(dir, prefix = "") {
  const out = []
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${e.name}` : e.name
    if (e.isDirectory()) out.push(...(await walk(path.join(dir, e.name), rel)))
    else out.push(rel)
  }
  return out
}

const manifest = JSON.parse(await fs.readFile(path.join(root, "manifest.json"), "utf8"))
if (!manifest || typeof manifest.bucket !== "string" || !Array.isArray(manifest.files)) {
  console.error("manifest.json is not a storage backup manifest.")
  process.exit(1)
}
const listed = new Set(manifest.files.map((f) => f.key))
const problems = []
let bytes = 0
for (const entry of manifest.files) {
  let data
  try {
    data = await fs.readFile(path.join(root, entry.key))
  } catch {
    problems.push(`missing: ${entry.key}`)
    continue
  }
  bytes += data.byteLength
  const sha = createHash("sha256").update(data).digest("hex")
  if (data.byteLength !== entry.bytes || sha !== String(entry.sha256).toLowerCase()) problems.push(`checksum mismatch: ${entry.key}`)
}
for (const key of await walk(root)) if (!ignored.has(key) && !listed.has(key)) problems.push(`not in manifest: ${key}`)

console.log(`Bucket "${manifest.bucket}": ${manifest.files.length} file(s), ${bytes} bytes checked; ${problems.length} problem(s).`)
for (const p of problems) console.log(`  ${p}`)
process.exit(problems.length ? 1 : 0)
