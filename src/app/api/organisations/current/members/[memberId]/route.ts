import { NextRequest, NextResponse } from "next/server"
import { revalidatePath } from "next/cache"
import { audit } from "@/lib/audit"
import { withOrganisationContext } from "@/lib/organisation-context"
import { isOrgRole, requireOrganisationPermission } from "@/lib/organisation-permissions"
import { PermissionError, SessionEndedError } from "@/lib/session"
import { changeMemberRole, removeMember } from "@/lib/team/service"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function handleError(err: unknown) {
  if (err instanceof SessionEndedError) return NextResponse.json({ error: err.message }, { status: 401 })
  if (err instanceof PermissionError) return NextResponse.json({ error: err.message }, { status: 403 })
  return NextResponse.json({ error: "Internal server error." }, { status: 500 })
}

/** Change a member's role. The organisation comes from the verified session membership; the rules live in src/lib/team/rules.ts. */
export async function PATCH(req: NextRequest, context: { params: Promise<{ memberId: string }> }) {
  try {
    const { user, membership } = await requireOrganisationPermission("org:members:manage")
    const { memberId } = await context.params
    if (!UUID.test(memberId)) return NextResponse.json({ error: "Member not found." }, { status: 404 })
    let body: { role?: unknown }
    try {
      body = (await req.json()) as { role?: unknown }
    } catch {
      return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 })
    }
    if (!isOrgRole(body?.role)) return NextResponse.json({ error: "Invalid organisation role." }, { status: 400 })
    const newRole = body.role

    const actor = { userId: user.id, role: membership.role, organisationId: membership.organisationId }
    const outcome = await withOrganisationContext(user.id, membership.organisationId, (tx) =>
      changeMemberRole(tx, actor, memberId, newRole),
    )
    if (!outcome.ok)
      return NextResponse.json(
        { error: outcome.error },
        { status: outcome.status === 400 && outcome.error === "Member not found." ? 404 : outcome.status },
      )

    await audit({
      userId: user.id,
      userEmail: user.email,
      organisationId: membership.organisationId,
      action: "organisation.member_role_changed",
      entity: "organisation_member",
      entityId: outcome.memberId,
      details: { targetUserId: outcome.userId, previousRole: outcome.previousRole, newRole },
    }).catch(() => {})

    revalidatePath("/dashboard", "layout")
    return NextResponse.json({ ok: true, role: newRole })
  } catch (err) {
    return handleError(err)
  }
}

/** Remove a member from this organisation only. Their account, records and audit history are kept. */
export async function DELETE(_req: NextRequest, context: { params: Promise<{ memberId: string }> }) {
  try {
    const { user, membership } = await requireOrganisationPermission("org:members:manage")
    const { memberId } = await context.params
    if (!UUID.test(memberId)) return NextResponse.json({ error: "Member not found." }, { status: 404 })

    const actor = { userId: user.id, role: membership.role, organisationId: membership.organisationId }
    const outcome = await withOrganisationContext(user.id, membership.organisationId, (tx) => removeMember(tx, actor, memberId))
    if (!outcome.ok)
      return NextResponse.json(
        { error: outcome.error },
        { status: outcome.status === 400 && outcome.error === "Member not found." ? 404 : outcome.status },
      )

    await audit({
      userId: user.id,
      userEmail: user.email,
      organisationId: membership.organisationId,
      action: "organisation.member_removed",
      entity: "organisation_member",
      entityId: outcome.memberId,
      details: { targetUserId: outcome.userId, role: outcome.role },
    }).catch(() => {})

    revalidatePath("/dashboard", "layout")
    return NextResponse.json({ ok: true })
  } catch (err) {
    return handleError(err)
  }
}
