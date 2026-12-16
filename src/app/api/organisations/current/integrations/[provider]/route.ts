import { NextRequest, NextResponse } from "next/server"
import { integrationsOffered } from "@/lib/feature-availability"
import { deleteOrganisationIntegration, isIntegrationProvider } from "@/lib/integrations"
import { withOrganisationContext } from "@/lib/organisation-context"
import { requireOrganisationPermission } from "@/lib/organisation-permissions"
import { PermissionError, SessionEndedError } from "@/lib/session"

/** Integrations are not offered in this release (src/lib/feature-availability.ts): no credential is read, stored or removed. */
function notOffered() {
  return NextResponse.json({ error: "Integrations are not available." }, { status: 404 })
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ provider: string }> },
) {
  if (!integrationsOffered()) return notOffered()
  try {
    const { user, membership } = await requireOrganisationPermission("org:settings:manage")
    const { provider } = await context.params

    if (!isIntegrationProvider(provider)) {
      return NextResponse.json({ error: "Unsupported integration provider." }, { status: 400 })
    }

    const deleted = await withOrganisationContext(user.id, membership.organisationId, () =>
      deleteOrganisationIntegration({
        organisationId: membership.organisationId,
        userId: user.id,
        userEmail: user.email,
        provider,
      }),
    )

    if (!deleted) {
      return NextResponse.json({ error: "Integration not found." }, { status: 404 })
    }

    return NextResponse.json({ ok: true })
  } catch (err) {
    if (err instanceof SessionEndedError) {
      return NextResponse.json({ error: err.message }, { status: 401 })
    }
    if (err instanceof PermissionError) {
      return NextResponse.json({ error: err.message }, { status: 403 })
    }
    return NextResponse.json({ error: "Failed to delete integration." }, { status: 500 })
  }
}
