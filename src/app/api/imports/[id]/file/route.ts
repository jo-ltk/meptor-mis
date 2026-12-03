/** Download the original uploaded file via a short-lived signed URL (after a permission check). */
import { NextResponse } from "next/server"
import { eq } from "drizzle-orm"
import { z } from "zod"
import { getDb } from "@/db"
import * as s from "@/db/schema"
import { apiError } from "@/lib/api"
import { audit } from "@/lib/audit"
import { requirePermission } from "@/lib/session"
import { getStorage } from "@/lib/storage"
import { withActiveOrganisationContext } from "@/lib/organisation-context"

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    // Original files can contain personal data: only roles that manage imports may download them.
    const user = await requirePermission("imports:manage")
    return await withActiveOrganisationContext(user.id, user.activeOrganisationId, async () => {
    const id = z.uuid().parse((await params).id)
    const [batch] = await getDb().select().from(s.importBatches).where(eq(s.importBatches.id, id))
    if (!batch) return NextResponse.json({ error: "Import not found." }, { status: 404 })
    const storage = getStorage()
    // A missing object (failed upload, restored database without files) is a clear 404, not a generic server error.
    if (!(await storage.exists(batch.storageKey))) return NextResponse.json({ error: "The original file is no longer in storage. Ask an administrator to restore it from the file backup." }, { status: 404 })
    const url = await storage.createSignedDownload(batch.storageKey, batch.originalFilename)
    await audit({ userId: user.id, userEmail: user.email, action: "import.download_original", entity: "import_batch", entityId: id })
    return NextResponse.redirect(new URL(url, req.url))
    })
  } catch (e) {
    return apiError(e)
  }
}
