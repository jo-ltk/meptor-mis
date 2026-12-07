/**
 * Organisation billing API for billing history.
 *
 * Organisation owners and administrators can:
 * - List invoices
 * - List payments
 */
import { NextResponse } from "next/server"
import { getCurrentUser } from "@/lib/session"
import { resolveActiveOrganisation, withOrganisationContext } from "@/lib/organisation-context"
import { billingInvoices, billingPayments } from "@/db/schema"
import { desc, eq } from "drizzle-orm"

export async function GET() {
  try {
    const user = await getCurrentUser()
    if (!user) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 })
    }

    const membership = await resolveActiveOrganisation(user.id, user.activeOrganisationId)
    if (!membership) {
      return NextResponse.json({ error: "No active organisation" }, { status: 400 })
    }

    const { invoices, payments } = await withOrganisationContext(user.id, membership.organisationId, async (tx) => {
      const invoices = await tx
        .select()
        .from(billingInvoices)
        .where(eq(billingInvoices.organisationId, membership.organisationId))
        .orderBy(desc(billingInvoices.createdAt))
        .limit(50)

      const payments = await tx
        .select()
        .from(billingPayments)
        .where(eq(billingPayments.organisationId, membership.organisationId))
        .orderBy(desc(billingPayments.createdAt))
        .limit(50)
      return { invoices, payments }
    })

    return NextResponse.json({ invoices, payments })
  } catch (error) {
    console.error("Failed to fetch billing history:", error)
    return NextResponse.json({ error: "Failed to fetch billing history" }, { status: 500 })
  }
}
