import { NextResponse, type NextRequest } from "next/server"
import { and, asc, eq, sql } from "drizzle-orm"
import { organisationMembers, user } from "@/db/schema"
import { withOrganisationContext } from "@/lib/organisation-context"
import { requireOrganisationPermission } from "@/lib/organisation-permissions"
import { PermissionError, SessionEndedError } from "@/lib/session"
import { clampPageSize, decodeCursor, splitCursorPage } from "@/lib/pagination"

/** Members by name (id breaks ties), at most 100 per page (default 50). `cursor` = the previous page's nextCursor. */
export async function GET(request?: NextRequest) {
  try {
    const { user: currentUser, membership } = await requireOrganisationPermission("org:members:view")
    const q = request?.nextUrl.searchParams ?? new URLSearchParams()
    const pageSize = clampPageSize(q.get("limit"), 50, 100)
    const rawCursor = q.get("cursor")
    const cursor = rawCursor ? decodeCursor(rawCursor) : null
    if (rawCursor && !cursor) return NextResponse.json({ error: "The page cursor is invalid. Reload the list." }, { status: 400 })
    const rows = await withOrganisationContext(currentUser.id, membership.organisationId, async (tx) =>
      tx
        .select({
          id: organisationMembers.id,
          userId: organisationMembers.userId,
          name: user.name,
          email: user.email,
          role: organisationMembers.role,
          isDefault: organisationMembers.isDefault,
          createdAt: organisationMembers.createdAt,
        })
        .from(organisationMembers)
        .innerJoin(user, eq(organisationMembers.userId, user.id))
        .where(
          and(
            eq(organisationMembers.organisationId, membership.organisationId),
            cursor ? sql`(${user.name}, ${organisationMembers.id}::text) > (${cursor.k}, ${cursor.id})` : undefined,
          ),
        )
        .orderBy(asc(user.name), asc(sql`${organisationMembers.id}::text`))
        .limit(pageSize + 1),
    )
    const page = splitCursorPage(
      rows,
      pageSize,
      (r) => r.name,
      (r) => String(r.id),
    )

    return NextResponse.json(
      { members: page.rows, currentRole: membership.role, nextCursor: page.nextCursor, hasMore: page.hasMore, pageSize },
      { headers: { "Cache-Control": "private, no-store" } },
    )
  } catch (err) {
    if (err instanceof SessionEndedError) {
      return NextResponse.json({ error: err.message }, { status: 401 })
    }
    if (err instanceof PermissionError) {
      return NextResponse.json({ error: err.message }, { status: 403 })
    }
    return NextResponse.json({ error: "Failed to load members." }, { status: 500 })
  }
}
