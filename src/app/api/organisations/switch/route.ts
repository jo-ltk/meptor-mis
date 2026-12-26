import { NextRequest, NextResponse } from "next/server"
import { revalidatePath } from "next/cache"
import { z } from "zod"
import { audit } from "@/lib/audit"
import { OrganisationAccessError, switchActiveOrganisation } from "@/lib/organisation-context"
import { getCurrentUser } from "@/lib/session"
import { readJsonBody } from "@/lib/json-body"

export async function POST(req: NextRequest) {
  const user = await getCurrentUser()
  if (!user) {
    return NextResponse.json({ error: "Your session has ended. Please sign in again." }, { status: 401 })
  }
  if (!user.sessionId) {
    return NextResponse.json({ error: "A valid session is required to switch organisations." }, { status: 401 })
  }

  let body: { organisationId?: unknown }
  try {
    body = await readJsonBody<{ organisationId?: unknown }>(req)
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 })
  }

  const id = z.string().trim().pipe(z.guid()).safeParse(body.organisationId)
  if (!id.success) return NextResponse.json({ error: "organisationId is required." }, { status: 400 })

  try {
    const activeOrganisation = await switchActiveOrganisation(user.sessionId, user.id, id.data)

    await audit({
      userId: user.id,
      userEmail: user.email,
      organisationId: activeOrganisation.organisationId,
      action: "organisation.switched",
      entity: "organisation",
      entityId: activeOrganisation.organisationId,
      details: { slug: activeOrganisation.slug, role: activeOrganisation.role },
    }).catch(() => {})

    revalidatePath("/dashboard", "layout")
    return NextResponse.json({ activeOrganisation })
  } catch (err) {
    if (err instanceof OrganisationAccessError) {
      return NextResponse.json({ error: err.message }, { status: 403 })
    }
    return NextResponse.json({ error: "Failed to switch organisation." }, { status: 500 })
  }
}
