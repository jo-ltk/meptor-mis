/**
 * Check that the Supabase bucket is private (read-only checks by default).
 *   pnpm storage:check              uses SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY / SUPABASE_STORAGE_BUCKET from this shell
 *   pnpm storage:check --roundtrip  also uploads a tiny test file, downloads it via a signed link, proves it is NOT public, deletes it
 * Prints results only - never keys.
 */
import { checkSupabaseStorage } from "@/lib/release/storage-check"

const url = process.env.SUPABASE_URL
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !serviceKey) {
  console.error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in this shell first (do not save them in the repository).")
  process.exit(2)
}
async function main() {
  const checks = await checkSupabaseStorage({
    url: url!,
    serviceKey: serviceKey!,
    bucket: process.env.SUPABASE_STORAGE_BUCKET || "mis-imports",
    roundTrip: process.argv.includes("--roundtrip"),
  })
  for (const c of checks) console.log(`${c.ok ? "PASS" : "FAIL"}  ${c.name} - ${c.detail}`)
  process.exit(checks.every((c) => c.ok) ? 0 : 1)
}
main().catch((e) => {
  console.error("Storage check crashed:", e instanceof Error ? e.message : e)
  process.exit(1)
})
