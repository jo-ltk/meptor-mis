"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import { runAction } from "@/lib/api"
import { audit } from "@/lib/audit"
import { requireFeature } from "@/lib/licence/enforcement"
import { dashboardConfigSchema, inaccessibleWidgets } from "@/lib/dashboard/registry"
import { resetOrganisationDashboard, resetUserDashboard, saveOrganisationDashboard, saveUserDashboard } from "@/lib/dashboard/service"
import { enabledModulesFor } from "@/lib/modules/access"
import { resolveActiveOrganisation } from "@/lib/organisation-context"
import { PermissionError, requirePermission } from "@/lib/session"

const scopeSchema = z.enum(["me", "organisation"])

/**
 * Who may save what: any signed-in user with dashboard access saves THEIR OWN arrangement; only someone who can manage organisation
 * settings saves the organisation default. The organisation and user always come from the verified session, never from the client.
 * Widgets the caller cannot see (module off, no permission) are rejected, not silently dropped.
 */
async function authorise(scope: z.infer<typeof scopeSchema>) {
  const user = await requirePermission(scope === "organisation" ? "settings:manage" : "reports:view")
  const membership = await resolveActiveOrganisation(user.id, user.activeOrganisationId)
  if (!membership) throw new PermissionError("You do not belong to an active organisation.")
  return { user, organisationId: membership.organisationId }
}

export async function saveDashboardAction(input: { scope: "me" | "organisation"; config: unknown }) {
  return runAction(async (tx) => {
    const scope = scopeSchema.parse(input.scope)
    const { user, organisationId } = await authorise(scope)
    await requireFeature(user, "dashboard-customization")
    const config = dashboardConfigSchema.parse(input.config)
    const bad = inaccessibleWidgets(config, user.role, await enabledModulesFor(user))
    if (bad.length) throw new PermissionError("That dashboard includes widgets you do not have access to.")
    if (scope === "me") await saveUserDashboard(tx, { organisationId, userId: user.id, input: config })
    else {
      await saveOrganisationDashboard(tx, { organisationId, userId: user.id, input: config })
      await audit(
        {
          userId: user.id,
          userEmail: user.email,
          organisationId,
          action: "dashboard.defaults_changed",
          entity: "dashboard",
          details: { layout: config.layout, hidden: config.hidden, order: config.order, density: config.density },
        },
        tx,
      )
    }
    revalidatePath("/dashboard")
    return true
  })
}

/** "me": drop the personal arrangement (follow the organisation default again). "organisation": restore the built-in default. */
export async function resetDashboardAction(input: { scope: "me" | "organisation" }) {
  return runAction(async (tx) => {
    const scope = scopeSchema.parse(input.scope)
    const { user, organisationId } = await authorise(scope)
    if (scope === "me") await resetUserDashboard(tx, { organisationId, userId: user.id })
    else {
      await resetOrganisationDashboard(tx, { organisationId, userId: user.id })
      await audit({ userId: user.id, userEmail: user.email, organisationId, action: "dashboard.defaults_reset", entity: "dashboard" }, tx)
    }
    revalidatePath("/dashboard")
    return true
  })
}
