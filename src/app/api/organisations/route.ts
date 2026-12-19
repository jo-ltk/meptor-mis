import { NextRequest, NextResponse } from "next/server"
import { revalidatePath } from "next/cache"
import { audit } from "@/lib/audit"
import {
  createOrganisationForUser,
  ensureOrganisationSeeded,
  listUserOrganisations,
  OrganisationConflictError,
  resolveActiveOrganisation,
  withOrganisationContext,
} from "@/lib/organisation-context"
import { demoOrganisationName, demoOrganisationSlug } from "@/lib/demo/model"
import { demoWorkspaceOf, ensureDemoLicence, isDemoAccount } from "@/lib/demo/service"
import { rateLimitedResponse } from "@/lib/rate-limit"
import { startOnboarding } from "@/lib/onboarding/service"
import { getCurrentUser } from "@/lib/session"
import { readJsonBody } from "@/lib/json-body"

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

  const limited = await rateLimitedResponse(`org-create:user:${user.id}`, 5, 3600)
  if (limited) return limited

  let body: { name?: unknown; slug?: unknown }
  try {
    body = await readJsonBody<{ name?: unknown; slug?: unknown }>(req)
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 })
  }

  if (typeof body.name !== "string") {
    return NextResponse.json({ error: "Organisation name is required." }, { status: 400 })
  }

  try {
    // A demo account (decided on the server) owns exactly one workspace, always named and slugged as a demo, and always gets the demo
    // licence. If an earlier attempt created the workspace but not its licence, this call finishes the job instead of making a second one.
    const demo = await isDemoAccount(user.id)
    if (demo) {
      const existing = await demoWorkspaceOf(user.id)
      if (existing) {
        await ensureOrganisationSeeded(user.id, existing.organisationId)
        await ensureDemoLicence(user.id, existing.organisationId, existing.name)
        await withOrganisationContext(user.id, existing.organisationId, (tx) =>
          startOnboarding(tx, { organisationId: existing.organisationId, userId: user.id }),
        )
        return NextResponse.json({ organisation: existing }, { status: 200 })
      }
    }
    const organisation = await createOrganisationForUser({
      userId: user.id,
      sessionId: user.sessionId,
      name: demo ? demoOrganisationName(body.name) : body.name,
      slug: demo
        ? demoOrganisationSlug(typeof body.slug === "string" && body.slug ? body.slug : body.name)
        : typeof body.slug === "string"
          ? body.slug
          : undefined,
    })
    if (demo) await ensureDemoLicence(user.id, organisation.organisationId, organisation.name)

    await audit({
      userId: user.id,
      userEmail: user.email,
      organisationId: organisation.organisationId,
      action: "organisation.created",
      entity: "organisation",
      entityId: organisation.organisationId,
      details: { name: organisation.name, slug: organisation.slug },
    }).catch(() => {})

    // A brand-new organisation gets the guided setup. Best effort: without the marker it simply behaves like any existing organisation.
    await withOrganisationContext(user.id, organisation.organisationId, (tx) =>
      startOnboarding(tx, { organisationId: organisation.organisationId, userId: user.id }),
    ).catch((e) => console.error("[organisations] onboarding marker failed:", e instanceof Error ? e.name : "UnknownError"))

    revalidatePath("/dashboard", "layout")
    return NextResponse.json({ organisation }, { status: 201 })
  } catch (err) {
    if (err instanceof OrganisationConflictError) {
      return NextResponse.json({ error: err.message }, { status: 409 })
    }
    // Database errors can carry SQL text and parameters; never return them to the browser.
    console.error("[organisations] create failed:", err instanceof Error ? err.name : "UnknownError")
    const known = err instanceof Error && /^Organisation (name|slug) /.test(err.message)
    return NextResponse.json(
      { error: known ? (err as Error).message : "The organisation could not be created. Please try again." },
      { status: known ? 400 : 500 },
    )
  }
}
