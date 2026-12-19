import { connection, NextRequest, NextResponse } from "next/server"
import { integrationsOffered } from "@/lib/feature-availability"
import { isIntegrationProvider, listOrganisationIntegrations, upsertOrganisationIntegration } from "@/lib/integrations"
import { withOrganisationContext } from "@/lib/organisation-context"
import { requireOrganisationPermission } from "@/lib/organisation-permissions"
import { PermissionError, SessionEndedError } from "@/lib/session"
import { readJsonBody } from "@/lib/json-body"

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
    const body = await readJsonBody<{
      provider?: unknown
      secret?: unknown
      config?: unknown
      status?: unknown
    }>(req)

    if (!isIntegrationProvider(body.provider)) {
      return NextResponse.json({ error: "Unsupported integration provider." }, { status: 400 })
    }
    const provider = body.provider

    const status = body.status === "disabled" ? "disabled" : "configured"
    if (typeof body.secret === "string" && body.secret.length > 4096) {
      return NextResponse.json({ error: "Secret is too long." }, { status: 400 })
    }
    const configEntries =
      body.config && typeof body.config === "object" && !Array.isArray(body.config)
        ? Object.entries(body.config as Record<string, unknown>).filter(([, v]) => typeof v === "string")
        : []
    if (configEntries.length > 20 || configEntries.some(([k, v]) => k.length > 64 || String(v).length > 512)) {
      return NextResponse.json({ error: "Integration config is too large." }, { status: 400 })
    }
    const config = configEntries.length ? Object.fromEntries(configEntries.map(([k, v]) => [k, String(v)])) : undefined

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
