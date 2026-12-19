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
import { safeErrorFacts } from "@/lib/api"
import { readJsonBody } from "@/lib/json-body"

export async function GET() {
  try {
    await requirePlatformAdmin()

    const plans = await listActivePlans()
    return NextResponse.json({ plans })
  } catch (error) {
    if (error instanceof Error && error.message.includes("Platform administrator")) {
      return NextResponse.json({ error: error.message }, { status: 403 })
    }
    console.error("Failed to list plans:", safeErrorFacts(error))
    return NextResponse.json({ error: "Failed to list plans" }, { status: 500 })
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
    if (error instanceof Error && error.message.includes("Platform administrator")) {
      return NextResponse.json({ error: error.message }, { status: 403 })
    }
    console.error("Failed to create plan:", safeErrorFacts(error))
    return NextResponse.json({ error: "Failed to create plan" }, { status: 500 })
  }
}
