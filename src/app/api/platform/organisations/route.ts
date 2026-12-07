import { NextResponse } from "next/server"
import { listPlatformOrganisations, requirePlatformAdmin } from "@/lib/platform-admin"
import { PermissionError, SessionEndedError } from "@/lib/session"

export async function GET() {
  try {
    const admin = await requirePlatformAdmin()
    const organisations = await listPlatformOrganisations(admin.id)
    return NextResponse.json({ organisations })
  } catch (err) {
    if (err instanceof SessionEndedError) {
      return NextResponse.json({ error: err.message }, { status: 401 })
    }
    if (err instanceof PermissionError) {
      return NextResponse.json({ error: err.message }, { status: 403 })
    }
    return NextResponse.json({ error: "Failed to load platform organisations." }, { status: 500 })
  }
}
