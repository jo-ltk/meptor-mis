import { connection, NextResponse, type NextRequest } from "next/server"
import { apiError } from "@/lib/api"
import { LEAD_TYPES, type LeadType } from "@/lib/domain"
import { searchRecords } from "@/lib/global-search"
import { withActiveOrganisationContext } from "@/lib/organisation-context"
import { can } from "@/lib/permissions"
import { getCurrentUser, requireLeadTypeModule, requirePermission, SessionEndedError } from "@/lib/session"
import { getCurrentOrgId } from "@/db/rls"

/** Records for the Ctrl+K palette. Each kind is only searched with the permission and module its own page needs. */
export async function GET(request: NextRequest) {
  await connection()
  try {
    const user = await getCurrentUser()
    if (!user) throw new SessionEndedError()
    const allowed = (check: Promise<unknown>) => check.then(() => true, () => false)
    const leadTypes: LeadType[] = []
    if (await allowed(requirePermission("reports:view")))
      for (const type of LEAD_TYPES) if (await allowed(requireLeadTypeModule(type))) leadTypes.push(type)
    const bd =
      can(user.role, "bd:view") && (await allowed(requirePermission("bd:view")))
        ? { companies: true, enquiries: true, assigneeId: user.role === "employee" ? user.id : undefined }
        : (false as const)
    const q = request.nextUrl.searchParams.get("q") ?? ""
    const records = await withActiveOrganisationContext(user.id, user.activeOrganisationId, (tx) =>
      searchRecords(tx, { organisationId: getCurrentOrgId()!, leadTypes, bd }, q),
    )
    return NextResponse.json({ records }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    return apiError(error)
  }
}
