/** Downloadable Excel template: one worksheet per data type + an instructions sheet (built in src/lib/imports/template.ts). */
import { connection } from "next/server"
import { apiError } from "@/lib/api"
import { fileResponse } from "@/lib/export"
import { templateFor, templateInputFrom } from "@/lib/imports/template"
import { requirePermission } from "@/lib/session"
import { getConfig, getSettings } from "@/lib/settings"
import { withActiveOrganisationContext } from "@/lib/organisation-context"
import { requireCurrentOrgId } from "@/db/rls"
import { inTurn } from "@/lib/in-turn"

export async function GET(req: Request) {
  await connection() // per-request: depends on the signed-in user and current settings
  try {
    const user = await requirePermission("reports:view")
    const { organisationId, input } = await withActiveOrganisationContext(user.id, user.activeOrganisationId, async () => {
      const [cfg, settings] = await inTurn(() => getConfig(), () => getSettings())
      return { organisationId: requireCurrentOrgId(), input: templateInputFrom(cfg, settings.currencies) }
    })
    // Built once per organisation + settings version; the content hash is the ETag. The permission and organisation are
    // checked above on every request, and the response stays private (never stored by a shared cache).
    const { body, etag } = await templateFor(organisationId, input)
    const quoted = `"${etag}"`
    const headers = { etag: quoted, "cache-control": "private, no-cache" }
    if (req.headers.get("if-none-match") === quoted) return new Response(null, { status: 304, headers })
    const res = fileResponse(body, "Meptor-MIS-import-template.xlsx", "xlsx")
    res.headers.set("etag", quoted)
    res.headers.set("cache-control", "private, no-cache")
    return res
  } catch (e) {
    return apiError(e)
  }
}
