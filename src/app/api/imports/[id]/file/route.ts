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

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    // Original files can contain personal data: only roles that manage imports may download them.
    const user = await requirePermission("imports:manage")
    const id = z.uuid().parse((await params).id)
    const [batch] = await getDb().select().from(s.importBatches).where(eq(s.importBatches.id, id))
    if (!batch) return NextResponse.json({ error: "Import not found." }, { status: 404 })
    const url = await getStorage().createSignedDownload(batch.storageKey, batch.originalFilename)
    await audit({ userId: user.id, userEmail: user.email, action: "import.download_original", entity: "import_batch", entityId: id })
    return NextResponse.redirect(new URL(url, req.url))
  } catch (e) {
    return apiError(e)
  }
}
