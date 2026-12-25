import { createHash, randomBytes } from "node:crypto"
import { NextRequest, NextResponse } from "next/server"
import { and, desc, eq, sql } from "drizzle-orm"
import { organisationInvitations } from "@/db/schema"
import { audit } from "@/lib/audit"
import { assertSeatAvailable } from "@/lib/licence/enforcement"
import { sendEmail } from "@/lib/email"
import { withActiveOrganisationContext } from "@/lib/organisation-context"
import { createOrganisationInvitation, normaliseInvitationEmail, parseInvitationRole } from "@/lib/organisation-invitations"
import { requireOrganisationPermission } from "@/lib/organisation-permissions"
import { rateLimitedResponse } from "@/lib/rate-limit"
import { PermissionError, SessionEndedError } from "@/lib/session"
import { clampPageSize, decodeCursor, splitCursorPage } from "@/lib/pagination"
import { readJsonBody } from "@/lib/json-body"

function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;")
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

/** Newest invitations first (id breaks ties), at most 100 per page (default 50). `cursor` = the previous page's nextCursor. */
export async function GET(request: NextRequest) {
  try {
    const { user, membership } = await requireOrganisationPermission("org:invitations:manage")
    const q = request?.nextUrl?.searchParams ?? new URLSearchParams()
    const pageSize = clampPageSize(q.get("limit"), 50, 100)
    const rawCursor = q.get("cursor")
    const cursor = rawCursor ? decodeCursor(rawCursor) : null
    if (rawCursor && (!cursor || !/^\d{4}-\d{2}-\d{2}[ T][\d:.]+([+-]\d{2}(:?\d{2})?|Z)?$/.test(cursor.k)))
      return NextResponse.json({ error: "The page cursor is invalid. Reload the list." }, { status: 400 })
    const rows = await withActiveOrganisationContext(user.id, membership.organisationId, (tx) =>
      tx
        .select({
          id: organisationInvitations.id,
          email: organisationInvitations.email,
          role: organisationInvitations.role,
          status: organisationInvitations.status,
          expiresAt: organisationInvitations.expiresAt,
          createdAt: organisationInvitations.createdAt,
          // Exact (microsecond) sort key for the cursor; a JS Date would round it to milliseconds.
          sortKey: sql<string>`${organisationInvitations.createdAt}::text`,
        })
        .from(organisationInvitations)
        .where(
          and(
            eq(organisationInvitations.organisationId, membership.organisationId),
            cursor
              ? sql`(${organisationInvitations.createdAt}, ${organisationInvitations.id}::text) < (${cursor.k}::timestamptz, ${cursor.id})`
              : undefined,
          ),
        )
        .orderBy(desc(organisationInvitations.createdAt), desc(sql`${organisationInvitations.id}::text`))
        .limit(pageSize + 1),
    )
    const page = splitCursorPage(
      rows,
      pageSize,
      (r) => r.sortKey,
      (r) => String(r.id),
    )
    const invitations = page.rows.map((r) => ({
      id: r.id,
      email: r.email,
      role: r.role,
      status: r.status,
      expiresAt: r.expiresAt,
      createdAt: r.createdAt,
    }))

    return NextResponse.json(
      { invitations, nextCursor: page.nextCursor, hasMore: page.hasMore, pageSize },
      { headers: { "Cache-Control": "private, no-store" } },
    )
  } catch (err) {
    return handleError(err)
  }
}

export async function POST(req: NextRequest) {
  try {
    const { user, membership } = await requireOrganisationPermission("org:invitations:manage")
    // Each invitation sends an e-mail: cap how many one administrator can trigger.
    const limited = await rateLimitedResponse(`invite:user:${user.id}:org:${membership.organisationId}`, 20, 600)
    if (limited) return limited
    let body: { email?: unknown; role?: unknown; expectedOrganisationId?: unknown }
    try {
      body = await readJsonBody<typeof body>(req)
    } catch {
      return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 })
    }
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 })
    }

    if (
      typeof body.expectedOrganisationId === "string" &&
      body.expectedOrganisationId.trim() &&
      body.expectedOrganisationId.trim() !== membership.organisationId
    ) {
      return NextResponse.json({ error: "Active organisation changed in another tab. Please reload and try again." }, { status: 409 })
    }

    const email = normaliseInvitationEmail(body.email)
    if (!email) {
      return NextResponse.json({ error: "A valid email address is required." }, { status: 400 })
    }

    const parsedRole = parseInvitationRole(body.role)
    if (!parsedRole.ok) {
      return NextResponse.json({ error: "Invalid role. Use owner, admin, manager, employee, recruiter or viewer." }, { status: 400 })
    }
    const role = parsedRole.role
    if (role === "owner" && membership.role !== "owner") {
      return NextResponse.json({ error: "Only an organisation owner can invite another owner." }, { status: 403 })
    }

    const rawToken = randomBytes(32).toString("hex")
    const tokenHash = hashToken(rawToken)

    const result = await withActiveOrganisationContext(user.id, membership.organisationId, async (tx) => {
      // Licence: refuse to grow the team past the licensed user limit (a no-op unless licence enforcement is on).
      await assertSeatAvailable(tx, user, membership.organisationId)
      return createOrganisationInvitation(tx, {
        organisationId: membership.organisationId,
        invitedByUserId: user.id,
        email,
        role,
        tokenHash,
      })
    })

    if ("conflict" in result) {
      return NextResponse.json({ error: result.conflict }, { status: 409 })
    }
    const created = result.created

    const baseUrl = process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin
    const acceptUrl = `${baseUrl}/dashboard/invitations/accept?token=${rawToken}`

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
      // Non-fatal: invitation is created, admin can share link or retry — but never silent.
      console.error(`[email] invitation email NOT SENT: ${err instanceof Error ? err.message : "unexpected error"}`)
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
