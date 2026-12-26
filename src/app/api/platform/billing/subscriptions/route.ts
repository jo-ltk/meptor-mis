/**
 * Platform administration API for organisation subscriptions.
 * Uses narrow SECURITY DEFINER platform function (0029) which independently verifies platform-admin identity.
 */
import { connection, NextRequest, NextResponse } from "next/server"
import { requirePlatformAdmin, listPlatformSubscriptions } from "@/lib/platform-admin"
import { routeError } from "@/lib/api"

export async function GET(request: NextRequest) {
  // Per-request (platform administrator session): stop build-time prerendering before any work.
  await connection()
  try {
    const admin = await requirePlatformAdmin()
    const searchParams = request.nextUrl.searchParams
    // Newest first, at most 100 per page (default 50); `cursor` comes from the previous page's nextCursor.
    const page = await listPlatformSubscriptions(admin.id, {
      search: searchParams.get("search"),
      status: searchParams.get("status"),
      cursor: searchParams.get("cursor"),
      limit: searchParams.get("limit"),
      plan: searchParams.get("plan"),
    })
    const subscriptions = page.rows.map((r) => ({
      id: r["id"],
      organisationId: r["organisation_id"],
      organisationName: r["organisation_name"],
      organisationSlug: r["organisation_slug"],
      planId: r["plan_id"] ?? null,
      planCode: r["plan_code"],
      planName: r["plan_name"],
      status: r["status"],
      trialEndsAt: r["trial_ends_at"] ?? null,
      currentPeriodStart: r["current_period_start"],
      currentPeriodEnd: r["current_period_end"],
      cancelledAt: r["cancelled_at"],
      createdAt: r["created_at"],
    }))
    return NextResponse.json(
      { subscriptions, nextCursor: page.nextCursor, hasMore: page.hasMore, pageSize: page.pageSize },
      { headers: { "Cache-Control": "private, no-store" } },
    )
  } catch (error) {
    return routeError(error, "Failed to list subscriptions")
  }
}
