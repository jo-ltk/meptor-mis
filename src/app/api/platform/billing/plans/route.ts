/**
 * Platform administration API for subscription plans.
 *
 * Platform administrators can:
 * - List all plans
 * - Create a plan
 * - Update a plan
 * - Deactivate a plan
 */
import { NextRequest, NextResponse } from "next/server"
import { requirePlatformAdmin } from "@/lib/platform-admin"
import { listActivePlans, createPlan, type CreatePlanInput } from "@/lib/billing"
import { routeError } from "@/lib/api"
import { readJsonBody } from "@/lib/json-body"

export async function GET() {
  try {
    await requirePlatformAdmin()

    const plans = await listActivePlans()
    return NextResponse.json({ plans })
  } catch (error) {
    return routeError(error, "Failed to list plans")
  }
}

export async function POST(request: NextRequest) {
  try {
    await requirePlatformAdmin()

    const body = await readJsonBody<CreatePlanInput>(request)

    // Validate input
    if (!body.code || !body.name || !body.interval || !body.currency || body.priceMinor === undefined) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 })
    }

    const plan = await createPlan(body)
    return NextResponse.json({ plan }, { status: 201 })
  } catch (error) {
    return routeError(error, "Failed to create plan")
  }
}
