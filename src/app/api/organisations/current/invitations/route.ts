import { createHash, randomBytes } from "node:crypto"
import { NextRequest, NextResponse } from "next/server"
import { and, desc, eq, gt } from "drizzle-orm"
import { getDb } from "@/db"
import { organisationInvitations, organisationMembers, user as userTable } from "@/db/schema"
import { audit } from "@/lib/audit"
import { EmailNotConfiguredError, sendEmail } from "@/lib/email"
import { withActiveOrganisationContext } from "@/lib/organisation-context"
import { isOrgRole, requireOrganisationPermission } from "@/lib/organisation-permissions"
import { PermissionError, SessionEndedError } from "@/lib/session"

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex")
}

function handleError(err: unknown) {
  if (err instanceof SessionEndedError) {
    return NextResponse.json({ error: err.message }, { status: 401 })
  }
  if (err instanceof PermissionError) {
    return NextResponse.json({ error: err.message }, { status: 403 })
  }
  return NextResponse.json({ error: "Internal server error." }, { status: 500 })
}

export async function GET() {
  try {
    const { user, membership } = await requireOrganisationPermission("org:invitations:manage")
    const invitations = await withActiveOrganisationContext(
      user.id,
      membership.organisationId,
      (tx) =>
        tx
          .select({
            id: organisationInvitations.id,
            email: organisationInvitations.email,
            role: organisationInvitations.role,
            status: organisationInvitations.status,
            expiresAt: organisationInvitations.expiresAt,
            createdAt: organisationInvitations.createdAt,
          })
          .from(organisationInvitations)
          .where(eq(organisationInvitations.organisationId, membership.organisationId))
          .orderBy(desc(organisationInvitations.createdAt)),
    )

    return NextResponse.json({ invitations })
  } catch (err) {
    return handleError(err)
  }
}

export async function POST(req: NextRequest) {
  try {
    const { user, membership } = await requireOrganisationPermission("org:invitations:manage")
    const body = (await req.json()) as {
      email?: unknown
      role?: unknown
      expectedOrganisationId?: unknown
    }

    if (
      typeof body.expectedOrganisationId === "string" &&
      body.expectedOrganisationId.trim() &&
      body.expectedOrganisationId.trim() !== membership.organisationId
    ) {
      return NextResponse.json(
        { error: "Active organisation changed in another tab. Please reload and try again." },
        { status: 409 },
      )
    }

    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : ""
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json({ error: "A valid email address is required." }, { status: 400 })
    }

    const role = isOrgRole(body.role) ? body.role : "viewer"
    if (role === "owner" && membership.role !== "owner") {
      return NextResponse.json({ error: "Only an organisation owner can invite another owner." }, { status: 403 })
    }

    const rawToken = randomBytes(32).toString("hex")
    const tokenHash = hashToken(rawToken)
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)

    const result = await withActiveOrganisationContext(
      user.id,
      membership.organisationId,
      async (tx) => {
        const [existingMember] = await tx
          .select({ id: organisationMembers.id })
          .from(organisationMembers)
          .innerJoin(userTable, eq(organisationMembers.userId, userTable.id))
          .where(
            and(
              eq(organisationMembers.organisationId, membership.organisationId),
              eq(userTable.email, email),
            ),
          )
          .limit(1)

        if (existingMember) {
          return { conflict: "This user is already a member of the organisation." as const }
        }

        const now = new Date()
        const [existingInvite] = await tx
          .select({ id: organisationInvitations.id })
          .from(organisationInvitations)
          .where(
            and(
              eq(organisationInvitations.organisationId, membership.organisationId),
              eq(organisationInvitations.email, email),
              eq(organisationInvitations.status, "pending"),
              gt(organisationInvitations.expiresAt, now),
            ),
          )
          .limit(1)

        if (existingInvite) {
          return { conflict: "An active invitation already exists for this email." as const }
        }

        const [created] = await tx
          .insert(organisationInvitations)
          .values({
            organisationId: membership.organisationId,
            email,
            role,
            tokenHash,
            invitedByUserId: user.id,
            status: "pending",
            expiresAt,
          })
          .returning({
            id: organisationInvitations.id,
            email: organisationInvitations.email,
            role: organisationInvitations.role,
            status: organisationInvitations.status,
            expiresAt: organisationInvitations.expiresAt,
          })

        return { created }
      },
    )

    if ("conflict" in result) {
      return NextResponse.json({ error: result.conflict }, { status: 409 })
    }
    const created = result.created

    const baseUrl = process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin
    const acceptUrl = `${baseUrl}/invitations/accept?token=${rawToken}`

    let emailSent = false
    try {
      await sendEmail({
        to: email,
        subject: `You are invited to join ${membership.name} on Meptor MIS`,
        text: `You have been invited to join ${membership.name} as ${role}.\n\nAccept your invitation:\n${acceptUrl}\n\nThis link expires in 7 days.`,
        html: `<p>You have been invited to join <strong>${escapeHtml(membership.name)}</strong> as <strong>${escapeHtml(role)}</strong>.</p><p><a href="${acceptUrl}">Accept invitation</a> (valid for 7 days).</p>`,
      })
      emailSent = true
    } catch (err) {
      if (!(err instanceof EmailNotConfiguredError)) {
        // Non-fatal: invitation is created, admin can share link or retry.
      }
    }

    await audit({
      userId: user.id,
      userEmail: user.email,
      organisationId: membership.organisationId,
      action: "organisation.invitation_created",
      entity: "organisation_invitation",
      entityId: created.id,
      details: { email, role, emailSent },
    }).catch(() => {})

    return NextResponse.json({ invitation: created, emailSent, acceptUrl }, { status: 201 })
  } catch (err) {
    return handleError(err)
  }
}
