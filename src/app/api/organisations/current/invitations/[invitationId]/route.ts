import { NextRequest, NextResponse } from "next/server"
import { and, eq } from "drizzle-orm"
import { organisationInvitations } from "@/db/schema"
import { audit } from "@/lib/audit"
import { withOrganisationContext } from "@/lib/organisation-context"
import { requireOrganisationPermission } from "@/lib/organisation-permissions"
import { routeError } from "@/lib/api"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function DELETE(_req: NextRequest, context: { params: Promise<{ invitationId: string }> }) {
  try {
    const { user, membership } = await requireOrganisationPermission("org:invitations:manage")
    const { invitationId } = await context.params
    if (!UUID.test(invitationId)) return NextResponse.json({ error: "Pending invitation not found." }, { status: 404 })

    const updated = await withOrganisationContext(user.id, membership.organisationId, async (tx) => {
      const [row] = await tx
        .update(organisationInvitations)
        .set({ status: "revoked" })
        .where(
          and(
            eq(organisationInvitations.id, invitationId),
            eq(organisationInvitations.organisationId, membership.organisationId),
            eq(organisationInvitations.status, "pending"),
          ),
        )
        .returning({ id: organisationInvitations.id })
      return row
    })

    if (!updated) {
      return NextResponse.json({ error: "Pending invitation not found." }, { status: 404 })
    }

    await audit({
      userId: user.id,
      userEmail: user.email,
      organisationId: membership.organisationId,
      action: "organisation.invitation_revoked",
      entity: "organisation_invitation",
      entityId: updated.id,
    }).catch(() => {})

    return NextResponse.json({ ok: true })
  } catch (err) {
    return routeError(err, "Failed to revoke invitation.")
  }
}
