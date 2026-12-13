import "server-only"
import { cache } from "react"
import { connection } from "next/server"
import { ensureDatabase } from "@/db/bootstrap"
import { resolveActiveOrganisationForRender, withActiveOrganisationContextForRender } from "@/lib/organisation-context"
import { getCurrentUser } from "@/lib/session"
import { getBranding } from "./service"
import type { Branding } from "./model"

export type ActiveBranding = { organisationId: string; organisationName: string; branding: Branding }

/** Branding of the signed-in user's active organisation, de-duplicated per request. Null when signed out. */
export const getActiveBranding = cache(async (): Promise<ActiveBranding | null> => {
  await connection()
  const user = await getCurrentUser()
  if (!user) return null
  await ensureDatabase()
  // Shares the render's membership lookup (one lookup instead of two); still verified per request, never across requests.
  const active = await resolveActiveOrganisationForRender(user.id, user.activeOrganisationId ?? null)
  if (!active) return null
  const branding = await withActiveOrganisationContextForRender(user.id, user.activeOrganisationId ?? null, () => getBranding())
  return { organisationId: active.organisationId, organisationName: active.name, branding }
})
