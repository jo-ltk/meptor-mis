/**
 * Platform administration API for billing overview metrics.
 *
 * Returns:
 * - Total organisations
 * - Organisations on active subscriptions
 * - Organisations on free plans
 * - Organisations on trial
 * - Past-due subscriptions
 * - Cancelled subscriptions
 * - MRR and ARR (where data supports)
 * - Recent subscription events
 * - Recent payments
 * - Failed payments
 */
import { NextRequest, NextResponse } from "next/server"
import { requirePlatformAdmin } from "@/lib/platform-admin"
import { getDb } from "@/db"
import {
  organisations,
  organisationSubscriptions,
  subscriptionPlans,
  billingInvoices,
  billingPayments,
  billingEvents,
} from "@/db/schema"
import { eq, and, desc, sql, count, sum } from "drizzle-orm"

export async function GET() {
  try {
    await requirePlatformAdmin()

    const db = getDb()

    // Total organisations
    const [totalOrgs] = await db.select({ count: count() }).from(organisations)

    // Organisations by subscription status
    const orgsByStatus = await db
      .select({
        status: organisationSubscriptions.status,
        count: count(),
      })
      .from(organisationSubscriptions)
      .innerJoin(organisations, eq(organisationSubscriptions.organisationId, organisations.id))
      .groupBy(organisationSubscriptions.status)

    const activeSubscriptions = orgsByStatus.find((s) => s.status === "active")?.count || 0
    const trialSubscriptions = orgsByStatus.find((s) => s.status === "trialing")?.count || 0
    const pastDueSubscriptions = orgsByStatus.find((s) => s.status === "past_due")?.count || 0
    const cancelledSubscriptions = orgsByStatus.find((s) => s.status === "cancelled")?.count || 0

    // Organisations on free plans (no subscription or inactive)
    const [freePlanOrgs] = await db
      .select({ count: count() })
      .from(organisations)
      .leftJoin(organisationSubscriptions, eq(organisations.id, organisationSubscriptions.organisationId))
      .where(
        sql`${organisationSubscriptions.id} IS NULL OR ${organisationSubscriptions.status} = 'cancelled'`
      )

    // MRR (Monthly Recurring Revenue) - sum of active subscription monthly prices
    const [mrrResult] = await db
      .select({
        total: sum(subscriptionPlans.priceMinor),
      })
      .from(organisationSubscriptions)
      .innerJoin(subscriptionPlans, eq(organisationSubscriptions.planId, subscriptionPlans.id))
      .where(and(eq(organisationSubscriptions.status, "active"), eq(subscriptionPlans.interval, "monthly")))

    const mrr = Number(mrrResult?.total || 0) / 100 // Convert from minor units

    // ARR (Annual Recurring Revenue) - MRR * 12 for monthly plans + yearly plans
    const [arrMonthlyResult] = await db
      .select({
        total: sum(subscriptionPlans.priceMinor),
      })
      .from(organisationSubscriptions)
      .innerJoin(subscriptionPlans, eq(organisationSubscriptions.planId, subscriptionPlans.id))
      .where(and(eq(organisationSubscriptions.status, "active"), eq(subscriptionPlans.interval, "monthly")))

    const [arrYearlyResult] = await db
      .select({
        total: sum(subscriptionPlans.priceMinor),
      })
      .from(organisationSubscriptions)
      .innerJoin(subscriptionPlans, eq(organisationSubscriptions.planId, subscriptionPlans.id))
      .where(and(eq(organisationSubscriptions.status, "active"), eq(subscriptionPlans.interval, "yearly")))

    const arrMonthly = Number(arrMonthlyResult?.total || 0) / 100
    const arrYearly = Number(arrYearlyResult?.total || 0) / 100
    const arr = arrMonthly * 12 + arrYearly

    // Recent subscription events (last 10)
    const recentEvents = await db
      .select({
        id: billingEvents.id,
        eventType: billingEvents.eventType,
        entityId: billingEvents.entityId,
        organisationId: billingEvents.organisationId,
        createdAt: billingEvents.createdAt,
      })
      .from(billingEvents)
      .orderBy(desc(billingEvents.createdAt))
      .limit(10)

    // Recent payments (last 10)
    const recentPayments = await db
      .select({
        id: billingPayments.id,
        organisationId: billingPayments.organisationId,
        amountMinor: billingPayments.amountMinor,
        currency: billingPayments.currency,
        status: billingPayments.status,
        createdAt: billingPayments.createdAt,
      })
      .from(billingPayments)
      .orderBy(desc(billingPayments.createdAt))
      .limit(10)

    // Failed payments (last 10)
    const failedPayments = await db
      .select({
        id: billingPayments.id,
        organisationId: billingPayments.organisationId,
        amountMinor: billingPayments.amountMinor,
        currency: billingPayments.currency,
        failureReason: billingPayments.failureReason,
        createdAt: billingPayments.createdAt,
      })
      .from(billingPayments)
      .where(eq(billingPayments.status, "failed"))
      .orderBy(desc(billingPayments.createdAt))
      .limit(10)

    return NextResponse.json({
      totalOrganisations: totalOrgs.count,
      activeSubscriptions,
      freePlanOrgs: freePlanOrgs.count,
      trialSubscriptions,
      pastDueSubscriptions,
      cancelledSubscriptions,
      mrr,
      arr,
      recentEvents,
      recentPayments,
      failedPayments,
    })
  } catch (error) {
    if (error instanceof Error && error.message.includes("Platform administrator")) {
      return NextResponse.json({ error: error.message }, { status: 403 })
    }
    console.error("Failed to fetch billing overview:", error)
    return NextResponse.json({ error: "Failed to fetch billing overview" }, { status: 500 })
  }
}
