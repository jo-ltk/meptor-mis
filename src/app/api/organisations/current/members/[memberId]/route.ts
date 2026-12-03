import { NextRequest, NextResponse } from "next/server"
import { revalidatePath } from "next/cache"
import { and, eq } from "drizzle-orm"
import { getDb } from "@/db"
import { organisationMembers } from "@/db/schema"
import { audit } from "@/lib/audit"
import { isOrgRole, requireOrganisationPermission } from "@/lib/organisation-permissions"
import { PermissionError, SessionEndedError } from "@/lib/session"

function handleError(err: unknown) {
  if (err instanceof SessionEndedError) {
    return NextResponse.json({ error: err.message }, { status: 401 })
  }
  if (err instanceof PermissionError) {
    return NextResponse.json({ error: err.message }, { status: 403 })
  }
  return NextResponse.json({ error: "Internal server error." }, { status: 500 })
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ memberId: string }> },
) {
  try {
    const { user, membership } = await requireOrganisationPermission("org:members:manage")
    const { memberId } = await context.params
    const body = (await req.json()) as { role?: unknown }

    if (!isOrgRole(body.role)) {
      return NextResponse.json({ error: "Invalid organisation role." }, { status: 400 })
    }
    const newRole = body.role

    if (newRole === "owner" && membership.role !== "owner") {
      return NextResponse.json({ error: "Only an organisation owner can assign the owner role." }, { status: 403 })
    }

    const db = getDb()
    const [target] = await db
      .select()
      .from(organisationMembers)
      .where(
        and(
          eq(organisationMembers.id, memberId),
          eq(organisationMembers.organisationId, membership.organisationId),
        ),
      )
      .limit(1)

    if (!target) {
      return NextResponse.json({ error: "Member not found." }, { status: 404 })
    }

    if (target.role === "owner" && membership.role !== "owner") {
      return NextResponse.json({ error: "Only an organisation owner can modify another owner." }, { status: 403 })
    }

    if (target.role === "owner" && newRole !== "owner") {
      const owners = await db
        .select({ id: organisationMembers.id })
        .from(organisationMembers)
        .where(
          and(
            eq(organisationMembers.organisationId, membership.organisationId),
            eq(organisationMembers.role, "owner"),
          ),
        )
      if (owners.length <= 1) {
        return NextResponse.json({ error: "Cannot demote the last organisation owner." }, { status: 400 })
      }
    }

    await db
      .update(organisationMembers)
      .set({ role: newRole, updatedAt: new Date() })
      .where(eq(organisationMembers.id, target.id))

    await audit({
      userId: user.id,
      userEmail: user.email,
      organisationId: membership.organisationId,
      action: "organisation.member_role_changed",
      entity: "organisation_member",
      entityId: target.id,
      details: { targetUserId: target.userId, previousRole: target.role, newRole },
    }).catch(() => {})

    revalidatePath("/", "layout")
    return NextResponse.json({ ok: true, role: newRole })
  } catch (err) {
    return handleError(err)
  }
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ memberId: string }> },
) {
  try {
    const { user, membership } = await requireOrganisationPermission("org:members:manage")
    const { memberId } = await context.params

    const db = getDb()
    const [target] = await db
      .select()
      .from(organisationMembers)
      .where(
        and(
          eq(organisationMembers.id, memberId),
          eq(organisationMembers.organisationId, membership.organisationId),
        ),
      )
      .limit(1)

    if (!target) {
      return NextResponse.json({ error: "Member not found." }, { status: 404 })
    }

    if (target.role === "owner" && membership.role !== "owner") {
      return NextResponse.json({ error: "Only an organisation owner can remove another owner." }, { status: 403 })
    }

    if (target.role === "owner") {
      const owners = await db
        .select({ id: organisationMembers.id })
        .from(organisationMembers)
        .where(
          and(
            eq(organisationMembers.organisationId, membership.organisationId),
            eq(organisationMembers.role, "owner"),
          ),
        )
      if (owners.length <= 1) {
        return NextResponse.json({ error: "Cannot remove the last organisation owner." }, { status: 400 })
      }
    }

    await db.delete(organisationMembers).where(eq(organisationMembers.id, target.id))

    await audit({
      userId: user.id,
      userEmail: user.email,
      organisationId: membership.organisationId,
      action: "organisation.member_removed",
      entity: "organisation_member",
      entityId: target.id,
      details: { targetUserId: target.userId, role: target.role },
    }).catch(() => {})

    revalidatePath("/", "layout")
    return NextResponse.json({ ok: true })
  } catch (err) {
    return handleError(err)
  }
}
