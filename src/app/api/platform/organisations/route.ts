import { NextResponse, type NextRequest } from "next/server"
import { InvalidCursorError, listPlatformOrganisationsPage, requirePlatformAdmin } from "@/lib/platform-admin"
import { PermissionError, SessionEndedError } from "@/lib/session"

export async function GET(request: NextRequest) {
  try {
    const admin = await requirePlatformAdmin()
    const q = request.nextUrl.searchParams
    // Newest first, at most 100 per page (default 50); `cursor` comes from the previous page's nextCursor.
    const page = await listPlatformOrganisationsPage(admin.id, { cursor: q.get("cursor"), limit: q.get("limit") })
    return NextResponse.json(
      { organisations: page.rows, nextCursor: page.nextCursor, hasMore: page.hasMore, pageSize: page.pageSize },
      { headers: { "Cache-Control": "private, no-store" } },
    )
  } catch (err) {
    if (err instanceof InvalidCursorError) return NextResponse.json({ error: err.message }, { status: 400 })
    if (err instanceof SessionEndedError) {
      return NextResponse.json({ error: err.message }, { status: 401 })
    }
    if (err instanceof PermissionError) {
      return NextResponse.json({ error: err.message }, { status: 403 })
    }
    return NextResponse.json({ error: "Failed to load platform organisations." }, { status: 500 })
  }
}
