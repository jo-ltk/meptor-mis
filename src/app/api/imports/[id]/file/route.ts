/** Download the original uploaded file via a short-lived signed URL (after a permission check). */
import { NextResponse } from "next/server"
import { and, eq } from "drizzle-orm"
import { z } from "zod"
import { getDb } from "@/db"
import * as s from "@/db/schema"
import { apiError } from "@/lib/api"
import { audit } from "@/lib/audit"
import { requirePermission } from "@/lib/session"
import { getStorage } from "@/lib/storage"
import { withActiveOrganisationContext } from "@/lib/organisation-context"
import { requireCurrentOrgId } from "@/db/rls"

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    // Original files can contain personal data: only roles that manage imports may download them.
    const user = await requirePermission("imports:manage")
    const id = z.uuid().parse((await params).id)
    const inOrganisation = <T>(fn: () => Promise<T>) => withActiveOrganisationContext(user.id, user.activeOrganisationId, fn)
    // Organisation filter on top of RLS: a batch id from another organisation is simply "not found".
    const [batch] = await inOrganisation(() =>
      getDb()
        .select({ storageKey: s.importBatches.storageKey, filename: s.importBatches.originalFilename })
        .from(s.importBatches)
        .where(and(eq(s.importBatches.id, id), eq(s.importBatches.organisationId, requireCurrentOrgId()))),
    )
    if (!batch) return NextResponse.json({ error: "Import not found." }, { status: 404 })
    // Between the two transactions: a slow storage service must not keep the server's only database connection.
    const storage = getStorage()
    // A missing object (failed upload, restored database without files) is a clear 404, not a generic server error.
    if (!(await storage.exists(batch.storageKey)))
      return NextResponse.json(
        { error: "The original file is no longer in storage. Ask an administrator to restore it from the file backup." },
        { status: 404 },
      )
    const url = await storage.createSignedDownload(batch.storageKey, batch.filename)
    await inOrganisation(() => audit({ userId: user.id, userEmail: user.email, action: "import.download_original", entity: "import_batch", entityId: id }))
    // Local storage returns a same-origin path. Redirect with a relative Location: building an absolute URL from req.url uses the
    // host the server believes it has (e.g. localhost behind a 127.0.0.1 listener), and the browser then drops the session cookie.
    if (url.startsWith("/")) return new NextResponse(null, { status: 307, headers: { location: url } })
    return NextResponse.redirect(url)
  } catch (e) {
    return apiError(e)
  }
}
