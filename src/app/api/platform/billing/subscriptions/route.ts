/**
 * Platform administration API for organisation subscriptions.
 * Uses narrow SECURITY DEFINER platform function (0029) which independently verifies platform-admin identity.
 */
import { NextRequest, NextResponse } from "next/server"
import { requirePlatformAdmin, listPlatformSubscriptions } from "@/lib/platform-admin"

export async function GET(request: NextRequest) {
  try {
    const admin = await requirePlatformAdmin()
    const searchParams = request.nextUrl.searchParams
    const rows = await listPlatformSubscriptions(admin.id, {
      search: searchParams.get("search"),
      status: searchParams.get("status"),
      plan: searchParams.get("plan"),
    })
    const subscriptions = rows.map((r) => ({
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
    return NextResponse.json({ subscriptions })
  } catch (error) {
    if (error instanceof Error && error.message.includes("Platform administrator")) {
      return NextResponse.json({ error: error.message }, { status: 403 })
    }
    console.error("Failed to list subscriptions:", error)
    return NextResponse.json({ error: "Failed to list subscriptions" }, { status: 500 })
  }
}
