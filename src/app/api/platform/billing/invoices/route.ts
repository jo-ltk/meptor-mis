/**
 * Platform administration API for billing invoices.
 * Uses narrow SECURITY DEFINER platform function (0029) which independently verifies platform-admin identity.
 */
import { NextRequest, NextResponse } from "next/server"
import { requirePlatformAdmin, listPlatformInvoices } from "@/lib/platform-admin"

export async function GET(request: NextRequest) {
  try {
    const admin = await requirePlatformAdmin()
    const searchParams = request.nextUrl.searchParams
    const rows = await listPlatformInvoices(admin.id, {
      search: searchParams.get("search"),
      status: searchParams.get("status"),
    })
    const invoices = rows.map((r) => ({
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
    return NextResponse.json({ invoices })
  } catch (error) {
    if (error instanceof Error && error.message.includes("Platform administrator")) {
      return NextResponse.json({ error: error.message }, { status: 403 })
    }
    console.error("Failed to list invoices:", error)
    return NextResponse.json({ error: "Failed to list invoices" }, { status: 500 })
  }
}
