import { NextRequest, NextResponse } from "next/server"
import { revalidatePath } from "next/cache"
import { requirePlatformAdmin, updatePlatformOrganisationStatus } from "@/lib/platform-admin"
import { PermissionError, SessionEndedError } from "@/lib/session"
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
    if (err instanceof SessionEndedError) {
      return NextResponse.json({ error: err.message }, { status: 401 })
    }
    if (err instanceof PermissionError) {
      return NextResponse.json({ error: err.message }, { status: 403 })
    }
    const message = err instanceof Error ? err.message : "Failed to update organisation status."
    return NextResponse.json({ error: message }, { status: 400 })
  }
}
