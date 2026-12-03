import { NextRequest, NextResponse } from "next/server"
import { revalidatePath } from "next/cache"
import { audit } from "@/lib/audit"
import {
  createOrganisationForUser,
  listUserOrganisations,
  OrganisationConflictError,
  resolveActiveOrganisation,
} from "@/lib/organisation-context"
import { getCurrentUser } from "@/lib/session"

export async function GET() {
  const user = await getCurrentUser()
  if (!user) {
    return NextResponse.json({ error: "Your session has ended. Please sign in again." }, { status: 401 })
  }

  const [organisations, active] = await Promise.all([
    listUserOrganisations(user.id),
    resolveActiveOrganisation(user.id, user.activeOrganisationId),
  ])

  return NextResponse.json({
    organisations,
    activeOrganisationId: active?.organisationId ?? null,
  })
}

export async function POST(req: NextRequest) {
  const user = await getCurrentUser()
  if (!user) {
    return NextResponse.json({ error: "Your session has ended. Please sign in again." }, { status: 401 })
  }

  let body: { name?: unknown; slug?: unknown }
  try {
    body = (await req.json()) as { name?: unknown; slug?: unknown }
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 })
  }

  if (typeof body.name !== "string") {
    return NextResponse.json({ error: "Organisation name is required." }, { status: 400 })
  }

  try {
    const organisation = await createOrganisationForUser({
      userId: user.id,
      sessionId: user.sessionId,
      name: body.name,
      slug: typeof body.slug === "string" ? body.slug : undefined,
    })

    await audit({
      userId: user.id,
      userEmail: user.email,
      organisationId: organisation.organisationId,
      action: "organisation.created",
      entity: "organisation",
      entityId: organisation.organisationId,
      details: { name: organisation.name, slug: organisation.slug },
    }).catch(() => {})

    revalidatePath("/", "layout")
    return NextResponse.json({ organisation }, { status: 201 })
  } catch (err) {
    if (err instanceof OrganisationConflictError) {
      return NextResponse.json({ error: err.message }, { status: 409 })
    }
    const message = err instanceof Error ? err.message : "Failed to create organisation."
    return NextResponse.json({ error: message }, { status: 400 })
  }
}
