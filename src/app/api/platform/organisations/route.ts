import { NextResponse, type NextRequest } from "next/server"
import { listPlatformOrganisationsPage, requirePlatformAdmin } from "@/lib/platform-admin"
import { routeError } from "@/lib/api"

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
    return routeError(err, "Failed to load platform organisations.")
  }
}
