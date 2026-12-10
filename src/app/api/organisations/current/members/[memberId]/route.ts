import { NextRequest, NextResponse } from "next/server"
import { revalidatePath } from "next/cache"
import { and, eq, sql } from "drizzle-orm"
import { organisationMembers } from "@/db/schema"
import { audit } from "@/lib/audit"
import { withOrganisationContext } from "@/lib/organisation-context"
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

    const outcome = await withOrganisationContext(user.id, membership.organisationId, async (tx) => {
      await tx.execute(
        sql`SELECT id FROM public.organisations WHERE id = ${membership.organisationId}::uuid FOR UPDATE`,
      )

      const [target] = await tx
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
        return { status: 404 as const, error: "Member not found." }
      }

      if (target.role === "owner" && membership.role !== "owner") {
        return { status: 403 as const, error: "Only an organisation owner can modify another owner." }
      }

      if (target.role === "owner" && newRole !== "owner") {
        const owners = await tx
          .select({ id: organisationMembers.id })
          .from(organisationMembers)
          .where(
            and(
              eq(organisationMembers.organisationId, membership.organisationId),
              eq(organisationMembers.role, "owner"),
            ),
          )
        if (owners.length <= 1) {
          return { status: 400 as const, error: "Cannot demote the last organisation owner." }
        }
      }

      await tx
        .update(organisationMembers)
        .set({ role: newRole, updatedAt: new Date() })
        .where(eq(organisationMembers.id, target.id))

      return { status: 200 as const, target }
    })

    if (outcome.status !== 200) {
      return NextResponse.json({ error: outcome.error }, { status: outcome.status })
    }
    const target = outcome.target

    await audit({
      userId: user.id,
      userEmail: user.email,
      organisationId: membership.organisationId,
      action: "organisation.member_role_changed",
      entity: "organisation_member",
      entityId: target.id,
      details: { targetUserId: target.userId, previousRole: target.role, newRole },
    }).catch(() => {})

    revalidatePath("/dashboard", "layout")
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

    const outcome = await withOrganisationContext(user.id, membership.organisationId, async (tx) => {
      await tx.execute(
        sql`SELECT id FROM public.organisations WHERE id = ${membership.organisationId}::uuid FOR UPDATE`,
      )

      const [target] = await tx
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
        return { status: 404 as const, error: "Member not found." }
      }

      if (target.role === "owner" && membership.role !== "owner") {
        return { status: 403 as const, error: "Only an organisation owner can remove another owner." }
      }

      if (target.role === "owner") {
        const owners = await tx
          .select({ id: organisationMembers.id })
          .from(organisationMembers)
          .where(
            and(
              eq(organisationMembers.organisationId, membership.organisationId),
              eq(organisationMembers.role, "owner"),
            ),
          )
        if (owners.length <= 1) {
          return { status: 400 as const, error: "Cannot remove the last organisation owner." }
        }
      }

      await tx.delete(organisationMembers).where(eq(organisationMembers.id, target.id))
      return { status: 200 as const, target }
    })

    if (outcome.status !== 200) {
      return NextResponse.json({ error: outcome.error }, { status: outcome.status })
    }
    const target = outcome.target

    await audit({
      userId: user.id,
      userEmail: user.email,
      organisationId: membership.organisationId,
      action: "organisation.member_removed",
      entity: "organisation_member",
      entityId: target.id,
      details: { targetUserId: target.userId, role: target.role },
    }).catch(() => {})

    revalidatePath("/dashboard", "layout")
    return NextResponse.json({ ok: true })
  } catch (err) {
    return handleError(err)
  }
}
