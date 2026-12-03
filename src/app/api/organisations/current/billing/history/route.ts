/**
 * Organisation billing API for billing history.
 *
 * Organisation owners and administrators can:
 * - List invoices
 * - List payments
 */
import { NextRequest, NextResponse } from "next/server"
import { getCurrentUser } from "@/lib/session"
import { resolveActiveOrganisation } from "@/lib/organisation-context"
import { getDb } from "@/db"
import { billingInvoices, billingPayments } from "@/db/schema"
import { eq, desc } from "drizzle-orm"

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

    const db = getDb()

    // Get invoices
    const invoices = await db
      .select()
      .from(billingInvoices)
      .where(eq(billingInvoices.organisationId, membership.organisationId))
      .orderBy(desc(billingInvoices.createdAt))
      .limit(50)

    // Get payments
    const payments = await db
      .select()
      .from(billingPayments)
      .where(eq(billingPayments.organisationId, membership.organisationId))
      .orderBy(desc(billingPayments.createdAt))
      .limit(50)

    return NextResponse.json({ invoices, payments })
  } catch (error) {
    console.error("Failed to fetch billing history:", error)
    return NextResponse.json({ error: "Failed to fetch billing history" }, { status: 500 })
  }
}
