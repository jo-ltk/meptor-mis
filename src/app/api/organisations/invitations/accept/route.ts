import { createHash } from "node:crypto"
import { NextRequest, NextResponse } from "next/server"
import { revalidatePath } from "next/cache"
import { and, eq, sql } from "drizzle-orm"
import { getAuthDb, getDb } from "@/db"
import { session } from "@/db/schema"
import { audit } from "@/lib/audit"
import { getCurrentUser } from "@/lib/session"
import { readJsonBody } from "@/lib/json-body"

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
    body = await readJsonBody<{ token?: unknown }>(req)
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 })
  }

  const rawToken = typeof body.token === "string" ? body.token.trim() : ""
  if (!rawToken) {
    return NextResponse.json({ error: "Invitation token is required." }, { status: 400 })
  }

  const tokenHash = hashToken(rawToken)

  // Accepting an invitation crosses the tenant boundary (the invitee is not a member yet).
  // The SECURITY DEFINER function verifies the signed-in user's email against the invitation and
  // atomically claims it; the caller never supplies an organisation id.
  type AcceptedRow = { organisation_id: string; role: string }
  let rows: AcceptedRow[]
  try {
    const res = await getDb().execute(sql`SELECT organisation_id, role FROM public.app_accept_invitation(${user.id}, ${tokenHash})`)
    rows = Array.isArray(res) ? (res as unknown as AcceptedRow[]) : ((res as unknown as { rows?: AcceptedRow[] }).rows ?? [])
  } catch {
    return NextResponse.json({ error: "This invitation could not be accepted." }, { status: 500 })
  }

  const accepted = rows[0]
  if (!accepted) {
    return NextResponse.json({ error: "This invitation is invalid, expired, or has already been used." }, { status: 404 })
  }

  if (user.sessionId) {
    // The session table is owned by Better Auth and has no policy for the runtime role.
    // The invitation is used up by now, so a failure here must not look like a failed accept: the person can still switch organisation.
    await getAuthDb()
      .update(session)
      .set({ activeOrganisationId: accepted.organisation_id, updatedAt: new Date() })
      .where(and(eq(session.id, user.sessionId), eq(session.userId, user.id)))
      .catch((e: unknown) => console.error("[invitations] session update failed:", e instanceof Error ? e.name : "UnknownError"))
  }

  await audit({
    userId: user.id,
    userEmail: user.email,
    organisationId: accepted.organisation_id,
    action: "organisation.invitation_accepted",
    entity: "organisation_invitation",
    details: { role: accepted.role },
  }).catch(() => {})

  revalidatePath("/dashboard", "layout")
  return NextResponse.json({ ok: true, organisationId: accepted.organisation_id })
}
