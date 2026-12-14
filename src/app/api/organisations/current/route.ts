import { NextRequest, NextResponse } from "next/server"
import { revalidatePath } from "next/cache"
import { eq } from "drizzle-orm"
import { organisations, organisationSettings } from "@/db/schema"
import { audit } from "@/lib/audit"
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

export async function GET() {
  try {
    const { user, membership } = await requireOrganisationPermission("org:view")

    const [[org], [settings]] = await withOrganisationContext(
      user.id,
      membership.organisationId,
      (tx) =>
        Promise.all([
          tx
            .select({
              id: organisations.id,
              name: organisations.name,
              slug: organisations.slug,
              status: organisations.status,
              plan: organisations.plan,
              createdAt: organisations.createdAt,
            })
            .from(organisations)
            .where(eq(organisations.id, membership.organisationId))
            .limit(1),
          tx
            .select({
              currency: organisationSettings.currency,
              fiscalYearStart: organisationSettings.fiscalYearStart,
              dataMode: organisationSettings.dataMode,
              aiEnabled: organisationSettings.aiEnabled,
              updatedAt: organisationSettings.updatedAt,
            })
            .from(organisationSettings)
            .where(eq(organisationSettings.organisationId, membership.organisationId))
            .limit(1),
        ]),
    )

    return NextResponse.json({
      organisation: org ?? null,
      settings: settings ?? null,
      role: membership.role,
    })
  } catch (err) {
    return handleError(err)
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const { user, membership } = await requireOrganisationPermission("org:settings:manage")
    const body = (await req.json()) as {
      name?: unknown
      currency?: unknown
      fiscalYearStart?: unknown
      dataMode?: unknown
      aiEnabled?: unknown
      expectedOrganisationId?: unknown
    }

    if (
      typeof body.expectedOrganisationId === "string" &&
      body.expectedOrganisationId.trim() &&
      body.expectedOrganisationId.trim() !== membership.organisationId
    ) {
      return NextResponse.json(
        { error: "Active organisation changed in another tab. Please reload and try again." },
        { status: 409 },
      )
    }

    if (body.name !== undefined) {
      if (typeof body.name !== "string" || body.name.trim().length < 2 || body.name.trim().length > 100) {
        return NextResponse.json({ error: "Organisation name must be between 2 and 100 characters." }, { status: 400 })
      }
    }

    if (body.currency !== undefined) {
      if (typeof body.currency !== "string" || !/^[A-Z]{3}$/.test(body.currency.trim())) {
        return NextResponse.json({ error: "Currency must be a valid 3-letter ISO code." }, { status: 400 })
      }
    }

    const now = new Date()
    const settingsPatch: Partial<typeof organisationSettings.$inferInsert> = { updatedAt: now }
    if (typeof body.currency === "string") {
      settingsPatch.currency = body.currency.trim()
    }
    if (typeof body.fiscalYearStart === "number" && body.fiscalYearStart >= 1 && body.fiscalYearStart <= 12) {
      settingsPatch.fiscalYearStart = Math.trunc(body.fiscalYearStart)
    }
    if (body.dataMode === "live" || body.dataMode === "demo") {
      settingsPatch.dataMode = body.dataMode
    }
    if (typeof body.aiEnabled === "boolean") {
      settingsPatch.aiEnabled = body.aiEnabled
    }

    await withOrganisationContext(user.id, membership.organisationId, async (tx) => {
      if (typeof body.name === "string") {
        await tx
          .update(organisations)
          .set({ name: body.name.trim(), updatedAt: now })
          .where(eq(organisations.id, membership.organisationId))
      }

      if (Object.keys(settingsPatch).length > 1) {
        await tx
          .update(organisationSettings)
          .set(settingsPatch)
          .where(eq(organisationSettings.organisationId, membership.organisationId))
      }
    })

    await audit({
      userId: user.id,
      userEmail: user.email,
      organisationId: membership.organisationId,
      action: "organisation.settings_updated",
      entity: "organisation",
      entityId: membership.organisationId,
      details: { updatedFields: Object.keys(body) },
    }).catch(() => {})

    revalidatePath("/dashboard", "layout")
    return NextResponse.json({ ok: true })
  } catch (err) {
    return handleError(err)
  }
}
