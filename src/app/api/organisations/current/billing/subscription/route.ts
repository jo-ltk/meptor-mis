/**
 * Organisation billing API for subscription management.
 *
 * Organisation owners and administrators can:
 * - Get current subscription
 * - Create a new subscription
 * - Cancel subscription
 */
import { NextRequest, NextResponse } from "next/server"
import { getCurrentUser } from "@/lib/session"
import { resolveActiveOrganisation } from "@/lib/organisation-context"
import {
  getActiveSubscription,
  createSubscription,
  cancelSubscription,
  getSubscriptionStatus,
  type CreateSubscriptionInput,
} from "@/lib/billing"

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

    const subscription = await getActiveSubscription(membership.organisationId)
    const status = await getSubscriptionStatus(membership.organisationId)

    return NextResponse.json({ subscription, status })
  } catch (error) {
    console.error("Failed to get subscription:", error)
    return NextResponse.json({ error: "Failed to get subscription" }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await getCurrentUser()
    if (!user) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 })
    }

    const membership = await resolveActiveOrganisation(user.id, user.activeOrganisationId)
    if (!membership) {
      return NextResponse.json({ error: "No active organisation" }, { status: 400 })
    }

    const body = (await request.json()) as CreateSubscriptionInput & { action?: "cancel"; cancelAtPeriodEnd?: boolean }

    if (body.action === "cancel") {
      await cancelSubscription(membership.organisationId, body.cancelAtPeriodEnd ?? true)
      return NextResponse.json({ success: true })
    }

    // Create subscription
    const subscription = await createSubscription({
      organisationId: membership.organisationId,
      planCode: body.planCode,
      trialDays: body.trialDays,
    })

    return NextResponse.json({ subscription }, { status: 201 })
  } catch (error) {
    console.error("Failed to manage subscription:", error)
    return NextResponse.json({ error: error instanceof Error ? error.message : "Failed to manage subscription" }, { status: 500 })
  }
}
