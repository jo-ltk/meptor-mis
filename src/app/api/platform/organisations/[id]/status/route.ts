import { NextRequest, NextResponse } from "next/server"
import { revalidatePath } from "next/cache"
import { requirePlatformAdmin, updatePlatformOrganisationStatus } from "@/lib/platform-admin"
import { routeError } from "@/lib/api"
import { readJsonBody } from "@/lib/json-body"

export async function PATCH(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const adminUser = await requirePlatformAdmin()
    const { id } = await context.params
    const body = await readJsonBody<{ status?: unknown }>(req)

    if (body.status !== "active" && body.status !== "suspended") {
      return NextResponse.json({ error: "Status must be 'active' or 'suspended'." }, { status: 400 })
    }

    const updated = await updatePlatformOrganisationStatus({
      adminUser,
      organisationId: id,
      status: body.status,
    })

    revalidatePath("/dashboard", "layout")
    return NextResponse.json({ organisation: updated })
  } catch (err) {
    return routeError(err, "Failed to update organisation status.", 400)
  }
}
