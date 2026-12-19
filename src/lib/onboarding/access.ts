/** Who still has to finish onboarding. Server only. The organisation always comes from the session, never from the client. */
import "server-only"
import { cache } from "react"
import { getCurrentOrgId } from "@/db/rls"
import { resolveActiveOrganisationMemo } from "@/lib/organisation-context"
import { orgRenderContext } from "@/lib/org-render-context"
import { LEGACY_ONBOARDING, type OnboardingState } from "./model"

type UserRef = { id: string; activeOrganisationId?: string | null }

const lookup = cache(async (userId: string, sessionOrganisationId: string, contextOrganisationId: string): Promise<OnboardingState> => {
  const organisationId =
    contextOrganisationId || (await resolveActiveOrganisationMemo(userId, sessionOrganisationId || null))?.organisationId || null
  if (!organisationId) return LEGACY_ONBOARDING
  return (await orgRenderContext(userId, organisationId)).onboarding
})

/** Onboarding state of the user's active organisation (completed for legacy organisations and users without one). */
export function onboardingStateFor(user: UserRef): Promise<OnboardingState> {
  return lookup(user.id, user.activeOrganisationId ?? "", getCurrentOrgId() ?? "")
}
