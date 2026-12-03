/**
 * Organisation billing API for available plans.
 *
 * Organisation owners and administrators can:
 * - List available plans for subscription
 */
import { NextRequest, NextResponse } from "next/server"
import { getCurrentUser } from "@/lib/session"
import { resolveActiveOrganisation } from "@/lib/organisation-context"
import { listActivePlans } from "@/lib/billing"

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

    const plans = await listActivePlans()
    return NextResponse.json({ plans })
  } catch (error) {
    console.error("Failed to list plans:", error)
    return NextResponse.json({ error: "Failed to list plans" }, { status: 500 })
  }
}
