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

export async function PATCH(request: NextRequest, { params }: { params: { code: string } }) {
  try {
    await requirePlatformAdmin()

    const body = (await request.json()) as UpdatePlanInput & { action?: "deactivate" }

    if (body.action === "deactivate") {
      await deactivatePlan(params.code)
      return NextResponse.json({ success: true })
    }

    const plan = await updatePlan(params.code, body)
    return NextResponse.json({ plan })
  } catch (error) {
    if (error instanceof Error && error.message.includes("Platform administrator")) {
      return NextResponse.json({ error: error.message }, { status: 403 })
    }
    if (error instanceof Error && error.message.includes("not found")) {
      return NextResponse.json({ error: error.message }, { status: 404 })
    }
    console.error("Failed to update plan:", error)
    return NextResponse.json({ error: "Failed to update plan" }, { status: 500 })
  }
}
