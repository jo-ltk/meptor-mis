/**
 * Platform administration API for billing invoices.
 *
 * Platform administrators can:
 * - List all invoices with filtering
 * - View invoice details
 */
import { NextRequest, NextResponse } from "next/server"
import { requirePlatformAdmin } from "@/lib/platform-admin"
import { getDb } from "@/db"
import {
  billingInvoices,
  organisations,
  organisationSubscriptions,
  subscriptionPlans,
} from "@/db/schema"
import { eq, and, desc, sql, like, or } from "drizzle-orm"

export async function GET(request: NextRequest) {
  try {
    await requirePlatformAdmin()

    const searchParams = request.nextUrl.searchParams
    const search = searchParams.get("search")
    const status = searchParams.get("status")

    const db = getDb()

    // Build query with filters
    const conditions = []

    if (status) {
      conditions.push(eq(billingInvoices.status, status))
    }

    if (search) {
      conditions.push(
        or(
          like(organisations.name, `%${search}%`),
          like(billingInvoices.invoiceNumber, `%${search}%`)
        )
      )
    }

    const invoices = await db
      .select({
        id: billingInvoices.id,
        organisationId: billingInvoices.organisationId,
        organisationName: organisations.name,
        organisationSlug: organisations.slug,
        subscriptionId: billingInvoices.subscriptionId,
        invoiceNumber: billingInvoices.invoiceNumber,
        status: billingInvoices.status,
        subtotalMinor: billingInvoices.subtotalMinor,
        taxMinor: billingInvoices.taxMinor,
        totalMinor: billingInvoices.totalMinor,
        currency: billingInvoices.currency,
        dueDate: billingInvoices.dueDate,
        periodStart: billingInvoices.periodStart,
        periodEnd: billingInvoices.periodEnd,
        createdAt: billingInvoices.createdAt,
      })
      .from(billingInvoices)
      .innerJoin(organisations, eq(billingInvoices.organisationId, organisations.id))
      .innerJoin(organisationSubscriptions, eq(billingInvoices.subscriptionId, organisationSubscriptions.id))
      .innerJoin(subscriptionPlans, eq(organisationSubscriptions.planId, subscriptionPlans.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(billingInvoices.createdAt))
      .limit(100)

    return NextResponse.json({ invoices })
  } catch (error) {
    if (error instanceof Error && error.message.includes("Platform administrator")) {
      return NextResponse.json({ error: error.message }, { status: 403 })
    }
    console.error("Failed to list invoices:", error)
    return NextResponse.json({ error: "Failed to list invoices" }, { status: 500 })
  }
}
