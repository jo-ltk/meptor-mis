/**
 * Local private storage endpoint (development only, STORAGE_DRIVER=local).
 * GET: download with a signed, expiring URL after server-side permission and record checks.
 */
import { NextResponse } from "next/server"
import { serverEnv } from "@/config/server"
import { ensureDatabase } from "@/db/bootstrap"
import { getDb } from "@/db"
import * as s from "@/db/schema"
import { getLocalStorage, verifySignature } from "@/lib/storage"
import { PermissionError, requirePermission } from "@/lib/session"
import { withActiveOrganisationContext } from "@/lib/organisation-context"
import { eq } from "drizzle-orm"

function check(url: URL) {
  const key = url.searchParams.get("key") ?? ""
  const exp = Number(url.searchParams.get("exp") ?? 0)
  const sig = url.searchParams.get("sig") ?? ""
  const name = url.searchParams.get("name") ?? ""
  if (!key || !exp || !sig || exp < Date.now() / 1000) return null
  const payload = `get|${key}|${exp}|${name}`
  return verifySignature(payload, sig) ? { key, name } : null
}

export async function GET(req: Request) {
  if ((serverEnv.STORAGE_DRIVER || "local") !== "local") return NextResponse.json({ error: "Not available" }, { status: 404 })
  const ok = check(new URL(req.url))
  if (!ok) return NextResponse.json({ error: "This download link has expired." }, { status: 403 })
  let user: Awaited<ReturnType<typeof requirePermission>>
  try {
    user = await requirePermission("imports:manage")
  } catch (e) {
    if (e instanceof PermissionError) return NextResponse.json({ error: e.message }, { status: 403 })
    return NextResponse.json({ error: "Sign in and try again." }, { status: 401 })
  }
  await ensureDatabase()
  const batch = await withActiveOrganisationContext(user.id, user.activeOrganisationId, async () => {
    const [row] = await getDb()
      .select({ id: s.importBatches.id })
      .from(s.importBatches)
      .where(eq(s.importBatches.storageKey, ok.key))
      .limit(1)
    return row
  })
  if (!batch) return NextResponse.json({ error: "Import not found." }, { status: 404 })
  let data: Uint8Array
  try {
    data = await getLocalStorage().read(ok.key)
  } catch {
    return NextResponse.json({ error: "The file is no longer in storage." }, { status: 404 })
  }
  const safeName = ok.name.replace(/[^\w.\- ()]/g, "_") || "file"
  return new NextResponse(Buffer.from(data), {
    headers: {
      "content-type": "application/octet-stream",
      "content-disposition": `attachment; filename="${safeName}"`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  })
}
