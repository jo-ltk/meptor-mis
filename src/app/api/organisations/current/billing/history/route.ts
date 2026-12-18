import { NextRequest, NextResponse } from "next/server"
import { loadOrganisationBillingHistory } from "@/lib/organisation-page-data"
import { requireOrganisationPermission } from "@/lib/organisation-permissions"
import { PermissionError, SessionEndedError } from "@/lib/session"

export async function GET(request: NextRequest) {
  try {
    const { user, membership } = await requireOrganisationPermission("org:members:manage") // billing data: owners/admins only
    const { invoices, payments } = await loadOrganisationBillingHistory(
      user.id,
      membership.organisationId,
      request.nextUrl.searchParams.get("invoiceCursor"),
      request.nextUrl.searchParams.get("paymentCursor"),
    )

    return NextResponse.json({
      invoices: invoices.rows,
      payments: payments.rows,
      invoicePagination: {
        nextCursor: invoices.nextCursor,
        prevCursor: invoices.prevCursor,
        hasNext: invoices.hasNext,
        hasPrev: invoices.hasPrev,
        pageSize: invoices.pageSize,
      },
      paymentPagination: {
        nextCursor: payments.nextCursor,
        prevCursor: payments.prevCursor,
        hasNext: payments.hasNext,
        hasPrev: payments.hasPrev,
        pageSize: payments.pageSize,
      },
    })
  } catch (error) {
    if (error instanceof SessionEndedError) {
      return NextResponse.json({ error: error.message }, { status: 401 })
    }
    if (error instanceof PermissionError) {
      return NextResponse.json({ error: error.message }, { status: 403 })
    }
    return NextResponse.json({ error: "Failed to fetch billing history." }, { status: 500 })
  }
}
