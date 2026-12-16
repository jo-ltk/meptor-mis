import { connection, NextRequest, NextResponse } from "next/server"
import { integrationsOffered } from "@/lib/feature-availability"
import {
  isIntegrationProvider,
  listOrganisationIntegrations,
  upsertOrganisationIntegration,
} from "@/lib/integrations"
import { withOrganisationContext } from "@/lib/organisation-context"
import { requireOrganisationPermission } from "@/lib/organisation-permissions"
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

/** Integrations are not offered in this release (src/lib/feature-availability.ts): no credential is read, stored or removed. */
function notOffered() {
  return NextResponse.json({ error: "Integrations are not available." }, { status: 404 })
}

export async function GET() {
  await connection()
  if (!integrationsOffered()) return notOffered()
  try {
    const { user, membership } = await requireOrganisationPermission("org:settings:manage")
    // organisation_integrations is tenant-owned and RLS-protected: read it inside the verified org context.
    const integrations = await withOrganisationContext(user.id, membership.organisationId, () =>
      listOrganisationIntegrations(membership.organisationId),
    )
    return NextResponse.json({ integrations })
  } catch (err) {
    return handleError(err)
  }
}

export async function PUT(req: NextRequest) {
  if (!integrationsOffered()) return notOffered()
  try {
    const { user, membership } = await requireOrganisationPermission("org:settings:manage")
    const body = (await req.json()) as {
      provider?: unknown
      secret?: unknown
      config?: unknown
      status?: unknown
    }

    if (!isIntegrationProvider(body.provider)) {
      return NextResponse.json({ error: "Unsupported integration provider." }, { status: 400 })
    }
    const provider = body.provider

    const status = body.status === "disabled" ? "disabled" : "configured"
    const config =
      body.config && typeof body.config === "object" && !Array.isArray(body.config)
        ? Object.fromEntries(
            Object.entries(body.config as Record<string, unknown>)
              .filter(([, v]) => typeof v === "string")
              .map(([k, v]) => [k, String(v)]),
          )
        : undefined

    const integration = await withOrganisationContext(user.id, membership.organisationId, () =>
      upsertOrganisationIntegration({
        organisationId: membership.organisationId,
        userId: user.id,
        userEmail: user.email,
        provider,
        secret: typeof body.secret === "string" ? body.secret : undefined,
        config,
        status,
      }),
    )

    return NextResponse.json({ integration })
  } catch (err) {
    return handleError(err)
  }
}
