import { NextResponse } from "next/server"
import { asc, eq } from "drizzle-orm"
import { organisationMembers, user } from "@/db/schema"
import { withOrganisationContext } from "@/lib/organisation-context"
import { requireOrganisationPermission } from "@/lib/organisation-permissions"
import { PermissionError, SessionEndedError } from "@/lib/session"

export async function GET() {
  try {
    const { user: currentUser, membership } = await requireOrganisationPermission("org:members:view")
    const members = await withOrganisationContext(currentUser.id, membership.organisationId, async (tx) =>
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
        .where(eq(organisationMembers.organisationId, membership.organisationId))
        .orderBy(asc(user.name)),
    )

    return NextResponse.json({ members, currentRole: membership.role })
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
