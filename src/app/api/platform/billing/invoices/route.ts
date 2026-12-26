/**
 * Platform administration API for billing invoices.
 * Uses narrow SECURITY DEFINER platform function (0029) which independently verifies platform-admin identity.
 */
import { connection, NextRequest, NextResponse } from "next/server"
import { requirePlatformAdmin, listPlatformInvoices } from "@/lib/platform-admin"
import { routeError } from "@/lib/api"

export async function GET(request: NextRequest) {
  // Per-request (platform administrator session): stop build-time prerendering before any work.
  await connection()
  try {
    const admin = await requirePlatformAdmin()
    const searchParams = request.nextUrl.searchParams
    // Newest first, at most 100 per page (default 50); `cursor` comes from the previous page's nextCursor.
    const page = await listPlatformInvoices(admin.id, {
      search: searchParams.get("search"),
      status: searchParams.get("status"),
      cursor: searchParams.get("cursor"),
      limit: searchParams.get("limit"),
    })
    const invoices = page.rows.map((r) => ({
      id: r["id"],
      organisationId: r["organisation_id"],
      organisationName: r["organisation_name"],
      subscriptionId: r["subscription_id"],
      planName: r["plan_name"] ?? null,
      planCode: r["plan_code"] ?? null,
      providerInvoiceId: r["provider_invoice_id"] ?? null,
      invoiceNumber: r["invoice_number"],
      status: r["status"],
      subtotalMinor: r["subtotal_minor"],
      taxMinor: r["tax_minor"],
      totalMinor: r["total_minor"],
      currency: r["currency"],
      dueDate: r["due_date"],
      periodStart: r["period_start"],
      periodEnd: r["period_end"],
      paidAt: r["paid_at"],
      createdAt: r["created_at"],
    }))
    return NextResponse.json(
      { invoices, nextCursor: page.nextCursor, hasMore: page.hasMore, pageSize: page.pageSize },
      { headers: { "Cache-Control": "private, no-store" } },
    )
  } catch (error) {
    return routeError(error, "Failed to list invoices")
  }
}
