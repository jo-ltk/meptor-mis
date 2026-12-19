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
import { canOrg } from "@/lib/organisation-permissions"
import { enforceRateLimit, RateLimitedError } from "@/lib/rate-limit"
import { resolveActiveOrganisation, withOrganisationContext } from "@/lib/organisation-context"
import { getActiveSubscription, createSubscription, cancelSubscription, getSubscriptionStatus } from "@/lib/billing"
import { safeErrorFacts } from "@/lib/api"
import { z } from "zod"
import { readJsonBody } from "@/lib/json-body"

const postBodySchema = z.object({
  action: z.literal("cancel").optional(),
  planCode: z.string().trim().min(1).max(64).optional(),
  cancelAtPeriodEnd: z.boolean().optional(),
})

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
    if (!canOrg(membership.role, "org:members:manage")) {
      return NextResponse.json({ error: "Only organisation owners and admins can view billing." }, { status: 403 })
    }

    const { subscription, status } = await withOrganisationContext(user.id, membership.organisationId, async () => ({
      subscription: await getActiveSubscription(membership.organisationId),
      status: await getSubscriptionStatus(membership.organisationId),
    }))

    return NextResponse.json({ subscription, status })
  } catch (error) {
    console.error("Failed to get subscription:", safeErrorFacts(error))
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

    const parsed = postBodySchema.safeParse(await readJsonBody(request).catch(() => null))
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid request." }, { status: 400 })
    }
    const body = parsed.data

    // Owners and admins only for billing changes (P9-RBAC-BILLING-001); organisationId comes from server-side membership, not caller input.
    if (!canOrg(membership.role, "org:members:manage")) {
      return NextResponse.json({ error: "Only organisation owners and admins can manage billing." }, { status: 403 })
    }

    // Phase 9.1 app-wide rate limiting for billing operations (trusted server-side identity + org).
    try {
      await enforceRateLimit(`billing:user:${user.id}:org:${membership.organisationId}`, 10, 60)
    } catch (e) {
      if (e instanceof RateLimitedError)
        return NextResponse.json({ error: e.message }, { status: 429, headers: { "retry-after": String(e.retryAfterSeconds) } })
      throw e
    }

    if (body.action === "cancel") {
      await cancelSubscription(membership.organisationId, body.cancelAtPeriodEnd ?? true)
      return NextResponse.json({ success: true })
    }

    if (!body.planCode) {
      return NextResponse.json({ error: "planCode is required." }, { status: 400 })
    }
    // Trial length comes from the plan server-side, never from the caller.
    const subscription = await createSubscription({
      organisationId: membership.organisationId,
      planCode: body.planCode,
    })

    return NextResponse.json({ subscription }, { status: 201 })
  } catch (error) {
    console.error("Failed to manage subscription:", safeErrorFacts(error))
    return NextResponse.json({ error: "Failed to manage subscription" }, { status: 500 })
  }
}
