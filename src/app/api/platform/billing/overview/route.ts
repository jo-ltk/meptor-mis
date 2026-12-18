/**
 * Platform administration API for billing overview metrics.
 *
 * Uses narrow SECURITY DEFINER platform function (0029) which independently verifies
 * platform-admin identity in the DB. Server-side requirePlatformAdmin remains required.
 */
import { connection, NextResponse } from "next/server"
import { requirePlatformAdmin, getPlatformBillingOverview } from "@/lib/platform-admin"
import { safeErrorFacts } from "@/lib/api"

export async function GET() {
  // Per-request (session + organisation): stop build-time prerendering before any work, so the session lookup never
  // runs against a finished prerender (it used to log "headers() rejects when the prerender is complete").
  await connection()
  try {
    const admin = await requirePlatformAdmin()
    const data = await getPlatformBillingOverview(admin.id)

    const statusCounts = data.status_counts ?? {}
    const mrrPaise = Number(data.mrr_paise ?? 0)
    const arrYearlyPaise = Number(data.arr_paise_yearly ?? 0)
    const mrr = mrrPaise / 100
    const arr = (mrrPaise / 100) * 12 + (arrYearlyPaise / 100)
    const totalOrgs = Number(data.total_orgs ?? 0)
    const paidActive = Number(data.paid_active ?? 0)
    const freeCount = Number(data.free_count ?? 0)
    const trialSubscriptions = Number(data.trial_count ?? 0)
    const pastDueSubscriptions = Number(data.past_due_count ?? 0)
    const cancelledSubscriptions = Number(data.cancelled_count ?? 0)

    return NextResponse.json({
      totalOrganisations: totalOrgs,
      activeSubscriptions: paidActive,
      freePlanOrgs: Math.max(0, totalOrgs - paidActive - trialSubscriptions - pastDueSubscriptions),
      trialSubscriptions,
      pastDueSubscriptions,
      cancelledSubscriptions,
      mrr,
      arr,
      recentEvents: data.recent_events ?? [],
      recentPayments: data.recent_payments ?? [],
      failedPayments: data.failed_payments ?? [],
      // kept for transparency
      _statusCounts: statusCounts,
      _freeCount: freeCount,
    })
  } catch (error) {
    if (error instanceof Error && error.message.includes("Platform administrator")) {
      return NextResponse.json({ error: error.message }, { status: 403 })
    }
    console.error("Failed to fetch billing overview:", safeErrorFacts(error))
    return NextResponse.json({ error: "Failed to fetch billing overview" }, { status: 500 })
  }
}
