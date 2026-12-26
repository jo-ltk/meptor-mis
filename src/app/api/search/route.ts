import { connection, NextResponse, type NextRequest } from "next/server"
import { apiError } from "@/lib/api"
import { LEAD_TYPES, type LeadType } from "@/lib/domain"
import { searchRecords } from "@/lib/global-search"
import { withActiveOrganisationContext } from "@/lib/organisation-context"
import { can, leadPermission } from "@/lib/permissions"
import { getCurrentUser, PermissionError, requireLeadTypeModule, requirePart, requirePermission, SessionEndedError } from "@/lib/session"
import { getCurrentOrgId } from "@/db/rls"

/** Records for the Ctrl+K palette. Each kind is only searched with the permission and module its own page needs. */
export async function GET(request: NextRequest) {
  await connection()
  try {
    const user = await getCurrentUser()
    if (!user) throw new SessionEndedError()
    const allowed = (check: Promise<unknown>) => 
      check.then(
        () => true,
        (e: unknown) => {
          // Only a real "no" leaves a kind out. A failed lookup is an error, or existing records would look missing.
          if (e instanceof PermissionError && !(e instanceof SessionEndedError)) return false
          throw e
        },
      )
    const leadTypes: LeadType[] = []
    for (const type of LEAD_TYPES)
      if ((await allowed(requirePermission(leadPermission(type, "view")))) && (await allowed(requireLeadTypeModule(type)))) leadTypes.push(type)
    // Each BD kind is searched only when its own part is switched on, as on its page;
    // payments are finance-only, so employees never get payment rows.
    const bd =
      can(user.role, "bd:view") && (await allowed(requirePermission("bd:view")))
        ? {
            companies: await allowed(requirePart("bd-companies")),
            enquiries: await allowed(requirePart("bd-enquiries")),
            quotations: await allowed(requirePart("bd-quotations")),
            workOrders: await allowed(requirePart("bd-work-orders")),
            invoices: await allowed(requirePart("bd-invoices")),
            payments: user.role !== "employee" && (await allowed(requirePart("bd-invoices"))),
            assigneeId: user.role === "employee" ? user.id : undefined,
          }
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
