import { NextRequest, NextResponse } from "next/server"
import { revalidatePath } from "next/cache"
import { eq } from "drizzle-orm"
import { getDb } from "@/db"
import { organisations, organisationSettings } from "@/db/schema"
import { audit } from "@/lib/audit"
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
    const { membership } = await requireOrganisationPermission("org:view")
    const db = getDb()

    const [[org], [settings]] = await Promise.all([
      db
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
      db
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
    ])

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
    }

    const db = getDb()
    const now = new Date()

    if (typeof body.name === "string") {
      const name = body.name.trim()
      if (name.length < 2 || name.length > 100) {
        return NextResponse.json({ error: "Organisation name must be between 2 and 100 characters." }, { status: 400 })
      }
      await db
        .update(organisations)
        .set({ name, updatedAt: now })
        .where(eq(organisations.id, membership.organisationId))
    }

    const settingsPatch: Partial<typeof organisationSettings.$inferInsert> = { updatedAt: now }
    if (typeof body.currency === "string" && /^[A-Z]{3}$/.test(body.currency.trim())) {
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

    if (Object.keys(settingsPatch).length > 1) {
      await db
        .update(organisationSettings)
        .set(settingsPatch)
        .where(eq(organisationSettings.organisationId, membership.organisationId))
    }

    await audit({
      userId: user.id,
      userEmail: user.email,
      organisationId: membership.organisationId,
      action: "organisation.settings_updated",
      entity: "organisation",
      entityId: membership.organisationId,
      details: { updatedFields: Object.keys(body) },
    }).catch(() => {})

    revalidatePath("/", "layout")
    return NextResponse.json({ ok: true })
  } catch (err) {
    return handleError(err)
  }
}
