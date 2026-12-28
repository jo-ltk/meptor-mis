import "server-only"
import { eq } from "drizzle-orm"
import { serverEnv } from "@/config/server"
import { organisationSettings } from "@/db/schema"
import { evaluateAiGate } from "@/lib/assistant/gate"
import { resolveActiveOrganisation, withOrganisationContext } from "@/lib/organisation-context"

/** May this organisation's text or pictures be sent to an AI provider? Its own switch and the deployment one; anything unclear is no. */
export async function organisationAllowsAi(user: { id: string; activeOrganisationId?: string | null }): Promise<boolean> {
  const on = await (async () => {
    const membership = await resolveActiveOrganisation(user.id, user.activeOrganisationId ?? null)
    if (!membership) return false
    return withOrganisationContext(user.id, membership.organisationId, async (tx) => {
      const [row] = await tx
        .select({ aiEnabled: organisationSettings.aiEnabled })
        .from(organisationSettings)
        .where(eq(organisationSettings.organisationId, membership.organisationId))
        .limit(1)
      return row?.aiEnabled === true
    })
  })().catch(() => false)
  return evaluateAiGate({ envValue: serverEnv.AI_ASSISTANT_ENABLED, openRouterConfigured: true, orgAiEnabled: on }).allowed
}
