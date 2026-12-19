import { createHash, randomBytes } from "node:crypto"
import { NextRequest, NextResponse } from "next/server"
import { audit } from "@/lib/audit"
import { sendEmail } from "@/lib/email"
import { withOrganisationContext } from "@/lib/organisation-context"
import { requireOrganisationPermission } from "@/lib/organisation-permissions"
import { rateLimitedResponse } from "@/lib/rate-limit"
import { PermissionError, SessionEndedError } from "@/lib/session"
import { reissueInvitation } from "@/lib/team/service"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const escapeHtml = (v: string) =>
  v.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;")

/** Resend an invitation: new secret link and a fresh expiry; the previous link stops working. The token is returned once, never stored in clear. */
export async function POST(req: NextRequest, context: { params: Promise<{ invitationId: string }> }) {
  try {
    const { user, membership } = await requireOrganisationPermission("org:invitations:manage")
    const limited = await rateLimitedResponse(`invite:user:${user.id}:org:${membership.organisationId}`, 20, 600)
    if (limited) return limited
    const { invitationId } = await context.params
    if (!UUID.test(invitationId)) return NextResponse.json({ error: "Invitation not found." }, { status: 404 })

    const rawToken = randomBytes(32).toString("hex")
    const result = await withOrganisationContext(user.id, membership.organisationId, (tx) =>
      reissueInvitation(tx, membership.organisationId, invitationId, createHash("sha256").update(rawToken).digest("hex")),
    )
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status })

    const baseUrl = process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin
    const acceptUrl = `${baseUrl}/dashboard/invitations/accept?token=${rawToken}`
    let emailSent = false
    try {
      await sendEmail({
        to: result.email,
        subject: `Reminder: you are invited to join ${membership.name} on Meptor MIS`,
        text: `You have been invited to join ${membership.name} as ${result.role}.\n\nAccept your invitation:\n${acceptUrl}\n\nThis link expires in 7 days. Earlier links no longer work.`,
        html: `<p>You have been invited to join <strong>${escapeHtml(membership.name)}</strong> as <strong>${escapeHtml(result.role)}</strong>.</p><p><a href="${acceptUrl}">Accept invitation</a> (valid for 7 days; earlier links no longer work).</p>`,
      })
      emailSent = true
    } catch (err) {
      // Not fatal: the administrator still receives the link below — but never silent.
      console.error(`[email] invitation resend email NOT SENT: ${err instanceof Error ? err.message : "unexpected error"}`)
    }

    await audit({
      userId: user.id,
      userEmail: user.email,
      organisationId: membership.organisationId,
      action: "organisation.invitation_resent",
      entity: "organisation_invitation",
      entityId: invitationId,
      details: { email: result.email, role: result.role, emailSent },
    }).catch(() => {})

    return NextResponse.json({ ok: true, emailSent, acceptUrl, expiresAt: result.expiresAt })
  } catch (err) {
    if (err instanceof SessionEndedError) return NextResponse.json({ error: err.message }, { status: 401 })
    if (err instanceof PermissionError) return NextResponse.json({ error: err.message }, { status: 403 })
    return NextResponse.json({ error: "Internal server error." }, { status: 500 })
  }
}
