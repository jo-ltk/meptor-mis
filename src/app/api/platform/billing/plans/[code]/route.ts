/**
 * Platform administration API for individual subscription plans.
 *
 * Platform administrators can:
 * - Update a plan
 * - Deactivate a plan
 */
import { NextRequest, NextResponse } from "next/server"
import { requirePlatformAdmin } from "@/lib/platform-admin"
import { updatePlan, deactivatePlan, type UpdatePlanInput } from "@/lib/billing"
import { safeErrorFacts } from "@/lib/api"
import { readJsonBody } from "@/lib/json-body"

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  try {
    await requirePlatformAdmin()
    const { code } = await params

    const body = await readJsonBody<UpdatePlanInput & { action?: "deactivate" }>(request)

    if (body.action === "deactivate") {
      await deactivatePlan(code)
      return NextResponse.json({ success: true })
    }

    const plan = await updatePlan(code, body)
    return NextResponse.json({ plan })
  } catch (error) {
    if (error instanceof Error && error.message.includes("Platform administrator")) {
      return NextResponse.json({ error: error.message }, { status: 403 })
    }
    if (error instanceof Error && error.message.includes("not found")) {
      return NextResponse.json({ error: error.message }, { status: 404 })
    }
    console.error("Failed to update plan:", safeErrorFacts(error))
    return NextResponse.json({ error: "Failed to update plan" }, { status: 500 })
  }
}
