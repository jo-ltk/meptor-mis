/** Serves the active organisation's logo / favicon from private storage to its signed-in members only. */
import { NextResponse } from "next/server"
import { ensureDatabase } from "@/db/bootstrap"
import { requireCurrentOrgId } from "@/db/rls"
import { getBranding } from "@/lib/branding/service"
import { withActiveOrganisationContext } from "@/lib/organisation-context"
import { getCurrentUser } from "@/lib/session"
import { getStorage } from "@/lib/storage"

export async function GET(req: Request) {
  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ error: "Sign in to continue." }, { status: 401 })
  const kind = new URL(req.url).searchParams.get("kind")
  if (kind !== "logo" && kind !== "favicon") return NextResponse.json({ error: "Unknown image." }, { status: 400 })

  await ensureDatabase()
  const found = await withActiveOrganisationContext(user.id, user.activeOrganisationId, async () => {
    const b = await getBranding()
    return {
      organisationId: requireCurrentOrgId(),
      key: kind === "logo" ? b.assets.logoKey : b.assets.faviconKey,
      type: kind === "logo" ? b.assets.logoType : b.assets.faviconType,
    }
  })
  // Defence in depth: the stored key must live under this organisation's own folder.
  if (!found.key || !found.type || !found.key.startsWith(`branding/${found.organisationId}/`))
    return new NextResponse(null, { status: 404 })

  let data: Uint8Array
  try {
    data = await getStorage().read(found.key)
  } catch {
    return new NextResponse(null, { status: 404 })
  }
  return new NextResponse(Buffer.from(data), {
    headers: {
      "content-type": found.type,
      "content-length": String(data.byteLength),
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
    },
  })
}
