/**
 * Platform administration API for organisation subscriptions.
 *
 * Platform administrators can:
 * - List all subscriptions with filtering
 * - View subscription details
 */
import { NextRequest, NextResponse } from "next/server"
import { requirePlatformAdmin } from "@/lib/platform-admin"
import { getDb } from "@/db"
import {
  organisationSubscriptions,
  organisations,
  subscriptionPlans,
} from "@/db/schema"
import { eq, and, desc, sql, like, or } from "drizzle-orm"

export async function GET(request: NextRequest) {
  try {
    await requirePlatformAdmin()

    const searchParams = request.nextUrl.searchParams
    const search = searchParams.get("search")
    const status = searchParams.get("status")
    const plan = searchParams.get("plan")

    const db = getDb()

    // Build query with filters
    const conditions = []

    if (status) {
      conditions.push(eq(organisationSubscriptions.status, status))
    }

    if (plan) {
      conditions.push(eq(subscriptionPlans.code, plan))
    }

    if (search) {
      conditions.push(
        or(
          like(organisations.name, `%${search}%`),
          like(organisations.slug, `%${search}%`)
        )
      )
    }

    const subscriptions = await db
      .select({
        id: organisationSubscriptions.id,
        organisationId: organisationSubscriptions.organisationId,
        organisationName: organisations.name,
        organisationSlug: organisations.slug,
        planId: organisationSubscriptions.planId,
        planCode: subscriptionPlans.code,
        planName: subscriptionPlans.name,
        status: organisationSubscriptions.status,
        trialEndsAt: organisationSubscriptions.trialEndsAt,
        currentPeriodStart: organisationSubscriptions.currentPeriodStart,
        currentPeriodEnd: organisationSubscriptions.currentPeriodEnd,
        cancelledAt: organisationSubscriptions.cancelledAt,
        createdAt: organisationSubscriptions.createdAt,
      })
      .from(organisationSubscriptions)
      .innerJoin(organisations, eq(organisationSubscriptions.organisationId, organisations.id))
      .innerJoin(subscriptionPlans, eq(organisationSubscriptions.planId, subscriptionPlans.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(organisationSubscriptions.createdAt))
      .limit(100)

    return NextResponse.json({ subscriptions })
  } catch (error) {
    if (error instanceof Error && error.message.includes("Platform administrator")) {
      return NextResponse.json({ error: error.message }, { status: 403 })
    }
    console.error("Failed to list subscriptions:", error)
    return NextResponse.json({ error: "Failed to list subscriptions" }, { status: 500 })
  }
}
