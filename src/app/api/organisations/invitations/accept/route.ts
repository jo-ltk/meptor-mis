import { createHash } from "node:crypto"
import { NextRequest, NextResponse } from "next/server"
import { revalidatePath } from "next/cache"
import { and, eq, gt } from "drizzle-orm"
import { getDb } from "@/db"
import { organisationInvitations, organisationMembers, session } from "@/db/schema"
import { audit } from "@/lib/audit"
import { getCurrentUser } from "@/lib/session"

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex")
}

export async function POST(req: NextRequest) {
  const user = await getCurrentUser()
  if (!user) {
    return NextResponse.json({ error: "Please sign in to accept this invitation." }, { status: 401 })
  }

  let body: { token?: unknown }
  try {
    body = (await req.json()) as { token?: unknown }
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 })
  }

  const rawToken = typeof body.token === "string" ? body.token.trim() : ""
  if (!rawToken) {
    return NextResponse.json({ error: "Invitation token is required." }, { status: 400 })
  }

  const tokenHash = hashToken(rawToken)
  const db = getDb()
  const now = new Date()

  const [invitation] = await db
    .select()
    .from(organisationInvitations)
    .where(
      and(
        eq(organisationInvitations.tokenHash, tokenHash),
        eq(organisationInvitations.status, "pending"),
        gt(organisationInvitations.expiresAt, now),
      ),
    )
    .limit(1)

  if (!invitation) {
    return NextResponse.json({ error: "This invitation is invalid, expired, or has already been used." }, { status: 404 })
  }

  if (user.email.toLowerCase() !== invitation.email.toLowerCase()) {
    return NextResponse.json(
      { error: "This invitation was issued for a different email address." },
      { status: 403 },
    )
  }

  const claimed = await db.transaction(async (tx) => {
    const [updatedInvite] = await tx
      .update(organisationInvitations)
      .set({ status: "accepted", acceptedAt: now })
      .where(
        and(
          eq(organisationInvitations.id, invitation.id),
          eq(organisationInvitations.status, "pending"),
          gt(organisationInvitations.expiresAt, now),
        ),
      )
      .returning({ id: organisationInvitations.id })

    if (!updatedInvite) {
      return false
    }

    const [existingMember] = await tx
      .select({ id: organisationMembers.id })
      .from(organisationMembers)
      .where(
        and(
          eq(organisationMembers.organisationId, invitation.organisationId),
          eq(organisationMembers.userId, user.id),
        ),
      )
      .limit(1)

    if (!existingMember) {
      await tx.insert(organisationMembers).values({
        organisationId: invitation.organisationId,
        userId: user.id,
        role: invitation.role,
        isDefault: false,
      })
    }

    if (user.sessionId) {
      await tx
        .update(session)
        .set({ activeOrganisationId: invitation.organisationId, updatedAt: now })
        .where(and(eq(session.id, user.sessionId), eq(session.userId, user.id)))
    }
    return true
  })

  if (!claimed) {
    return NextResponse.json({ error: "This invitation is invalid, expired, or has already been used." }, { status: 404 })
  }

  await audit({
    userId: user.id,
    userEmail: user.email,
    organisationId: invitation.organisationId,
    action: "organisation.invitation_accepted",
    entity: "organisation_invitation",
    entityId: invitation.id,
    details: { role: invitation.role },
  }).catch(() => {})

  revalidatePath("/", "layout")
  return NextResponse.json({ ok: true, organisationId: invitation.organisationId })
}
