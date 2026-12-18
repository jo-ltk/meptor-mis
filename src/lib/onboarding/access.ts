/** Who still has to finish onboarding. Server only. The organisation always comes from the session, never from the client. */
import "server-only"
import { cache } from "react"
import { getCurrentOrgId, withUserContext } from "@/db/rls"
import { resolveActiveOrganisationMemo } from "@/lib/organisation-context"
import { requestMemo } from "@/lib/request-memo"
import { LEGACY_ONBOARDING, type OnboardingState } from "./model"
import { readOnboarding } from "./service"

type UserRef = { id: string; activeOrganisationId?: string | null }

const lookup = cache(async (userId: string, sessionOrganisationId: string, contextOrganisationId: string): Promise<OnboardingState> => {
  const organisationId =
    contextOrganisationId || (await resolveActiveOrganisationMemo(userId, sessionOrganisationId || null))?.organisationId || null
  if (!organisationId) return LEGACY_ONBOARDING
  return requestMemo("onboarding", [userId, organisationId], () =>
    withUserContext(userId, organisationId, (tx) => readOnboarding(tx, organisationId)),
  )
})

/** Onboarding state of the user's active organisation (completed for legacy organisations and users without one). */
export function onboardingStateFor(user: UserRef): Promise<OnboardingState> {
  return lookup(user.id, user.activeOrganisationId ?? "", getCurrentOrgId() ?? "")
}
